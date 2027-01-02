import { expect, test, type Page } from "@playwright/test";
import {
  API,
  documentText,
  makeDocument,
  makeUser,
  openDocument,
  openEditor,
  openEditorWithNetworkControl,
  type TestUser,
} from "./helpers";

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

const typeAtEnd = async (page: Page, text: string): Promise<void> => {
  await page.locator(".ql-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text, { delay: 15 });
};
const typeAtStart = async (page: Page, text: string): Promise<void> => {
  await page.locator(".ql-editor").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type(text, { delay: 15 });
};
const offlineBadge = (page: Page) => page.getByText(/(Offline|Reconnecting), edits kept/);
const saved = (page: Page) => page.getByText("Saved", { exact: true });
/** Long enough for unsent typing to have been copied to the device. */
const stored = (page: Page) => page.waitForTimeout(800);

test("offline typing survives closing the tab, and is merged with what others wrote meanwhile", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  const id = await makeDocument(request, alice, [bob], "middle");
  const { page: a, goOffline } = await openEditorWithNetworkControl(browser, alice, id);
  const b = await openEditor(browser, bob, id);

  goOffline();
  await expect(offlineBadge(a)).toBeVisible();
  await typeAtEnd(a, " [offline]");
  await stored(a);
  const context = a.context();
  await a.close();
  await typeAtStart(b, "[online] ");
  await expect(saved(b)).toBeVisible();

  const again = await context.newPage();
  await openDocument(again, id);
  await expect(again.getByText("Changes you made earlier were added.")).toBeVisible();
  await expect.poll(() => documentText(again)).toBe("[online] middle [offline]");
  await expect.poll(() => documentText(b)).toBe("[online] middle [offline]");

  // It is merged once: opening it again adds nothing.
  await again.reload();
  await expect(saved(again)).toBeVisible();
  await stored(again);
  expect(await documentText(again)).toBe("[online] middle [offline]");
});

test("offline typing survives being away so long that the server dropped the session", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const alice = await makeUser(request, "Alice");
  const id = await makeDocument(request, alice, [], "start");
  const { page, goOffline, goOnline } = await openEditorWithNetworkControl(browser, alice, id);

  goOffline();
  await expect(offlineBadge(page)).toBeVisible();
  await typeAtEnd(page, " and more");
  await page.waitForTimeout(65_000); // an empty session is kept for 60 seconds
  goOnline();

  // Only said when the old session was gone and the typing had to be merged into a new one.
  await expect(page.getByText("Changes you made earlier were added.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(saved(page)).toBeVisible();
  expect(await documentText(page)).toBe("start and more");
  await page.reload();
  await expect(saved(page)).toBeVisible();
  expect(await documentText(page)).toBe("start and more");
});

test("someone who lost edit access while offline can keep their words as a new document", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  const id = await makeDocument(request, alice, [bob], "agreed text");
  const { page, goOffline, goOnline } = await openEditorWithNetworkControl(browser, bob, id);

  goOffline();
  await expect(offlineBadge(page)).toBeVisible();
  await typeAtEnd(page, " and a late idea");
  await stored(page);
  await request.patch(`${API}/documents/${id}/collaborators/${String(bob.record._id)}`, {
    headers: auth(alice),
    data: { role: "viewer" },
  });
  goOnline();

  const notice = page.getByRole("alert").filter({ hasText: "You can no longer edit" });
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => documentText(page)).toBe("agreed text");
  await notice.getByRole("button", { name: "Save as a new document" }).click();
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect.poll(() => documentText(page)).toBe("agreed text and a late idea");
});

test("the notice about unsent words stays in sight and usable down a long page", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  const id = await makeDocument(request, alice, [bob], "line\n".repeat(80));
  const { page, goOffline, goOnline } = await openEditorWithNetworkControl(browser, bob, id);

  goOffline();
  await expect(offlineBadge(page)).toBeVisible();
  await typeAtEnd(page, " and a late idea");
  await stored(page);
  await request.patch(`${API}/documents/${id}/collaborators/${String(bob.record._id)}`, {
    headers: auth(alice),
    data: { role: "viewer" },
  });
  goOnline();

  const notice = page.getByRole("alert").filter({ hasText: "You can no longer edit" });
  await expect(notice).toBeInViewport({ timeout: 30_000 });
  // A side panel opens beside the document, and must not lie over the notice's buttons.
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await notice.getByRole("button", { name: "Discard" }).click({ timeout: 5_000 });
  await expect(page.getByRole("alertdialog")).toContainText("Discard these changes?");
});

test("two people formatting the same words at once end with the same formatting", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  const id = await makeDocument(request, alice, [bob], "shared words here");
  const [a, b] = [await openEditor(browser, alice, id), await openEditor(browser, bob, id)];
  for (const page of [a, b]) {
    await page.locator(".ql-editor").click();
    await page.keyboard.press("Control+a");
  }

  await Promise.all([a.keyboard.press("Control+b"), b.keyboard.press("Control+i")]);
  await Promise.all([a.keyboard.press("Control+Alt+1"), b.keyboard.press("Control+Alt+2")]);

  const markup = (page: Page) =>
    page.locator(".ql-editor").evaluate((editor) => {
      const copy = editor.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[data-cursor-id],[data-selection-id]").forEach((n) => {
        n.remove();
      });
      return copy.innerHTML;
    });
  await expect(saved(a)).toBeVisible();
  await expect(saved(b)).toBeVisible();
  await expect
    .poll(async () => (await markup(a)) === (await markup(b)), { timeout: 10_000 })
    .toBe(true);
  const result = await markup(a);
  expect(result).toContain("<strong>");
  expect(result).toContain("<em>");
  expect(result).toMatch(/<h[12]>/);
});

test("restoring a version while someone is typing leaves everyone with the same document", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  const id = await makeDocument(request, alice, [bob], "the original line");
  const headers = auth(alice);
  const named = await request.post(`${API}/documents/${id}/versions`, {
    headers,
    data: { label: "before" },
  });
  expect(named.ok()).toBeTruthy();
  const versions = (await (
    await request.get(`${API}/documents/${id}/versions`, { headers })
  ).json()) as { versions: { _id: string; label: string }[] };
  const before = versions.versions.find((v) => v.label === "before");
  const [a, b] = [await openEditor(browser, alice, id), await openEditor(browser, bob, id)];
  await typeAtEnd(a, " plus additions");
  await expect(saved(a)).toBeVisible();

  const typing = typeAtStart(b, "typed during the restore ");
  await b.waitForTimeout(100);
  const restored = await request.post(
    `${API}/documents/${id}/versions/${String(before?._id)}/restore`,
    { headers },
  );
  expect(restored.ok()).toBeTruthy();
  await typing;

  await expect
    .poll(async () => (await documentText(a)) === (await documentText(b)), { timeout: 10_000 })
    .toBe(true);
  const text = await documentText(a);
  expect(text).toContain("the original line");
  expect(text).not.toContain("plus additions");
  await expect(saved(b)).toBeVisible();
});
