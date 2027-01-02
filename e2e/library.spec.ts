import { expect, test, type Page } from "@playwright/test";
import { API, makeDocument, makeUser, newLoggedInPage, type TestUser } from "./helpers";

// Phase 3: a person's own library, in real browsers.

const card = (page: Page, title: string) => page.getByRole("heading", { name: title, level: 3 });

async function cardAction(page: Page, title: string, action: string): Promise<void> {
  await page.getByRole("button", { name: `Options for ${title}` }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

const titled = async (
  request: Parameters<typeof makeUser>[0],
  user: TestUser,
  title: string,
  text: string,
) => {
  const id = await makeDocument(request, user, [], text);
  await request.patch(`${API}/documents/${id}/title`, {
    headers: { Authorization: `Bearer ${user.token}` },
    data: { title },
  });
  return id;
};

test("folders: make one, move a document in, and delete it without losing the document", async ({
  browser,
  request,
}) => {
  const user = await makeUser(request, "Fola");
  await titled(request, user, "Launch plan", "text");
  const page = await newLoggedInPage(browser, user);
  await page.goto("/dashboard");

  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  await sidebar.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("Folder name").fill("Work");
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(page.getByRole("heading", { name: "Work", level: 1 })).toBeVisible();
  await expect(page.getByText("This folder is empty")).toBeVisible();

  await sidebar.getByRole("button", { name: "All documents" }).click();
  await cardAction(page, "Launch plan", "Move to folder");
  await page.getByRole("radio", { name: "Work" }).check();
  await page.getByRole("button", { name: "Move", exact: true }).click();

  await sidebar.getByRole("button", { name: /^Work/ }).click();
  await expect(card(page, "Launch plan")).toBeVisible();
  // It is still there after a reload: the server keeps it.
  await page.reload();
  await expect(card(page, "Launch plan")).toBeVisible();

  // A folder inside it: deleting that one hands its document back to this one.
  await page.getByRole("button", { name: "New folder" }).last().click();
  await page.getByLabel("Folder name").fill("Drafts");
  await page.getByRole("button", { name: "Create folder" }).click();
  await cardAction(page, "Launch plan", "Move to folder");
  await page.getByRole("radio", { name: "Drafts" }).check();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(card(page, "Launch plan")).toHaveCount(0);
  await page.getByRole("list", { name: "Folders inside" }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Drafts", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Folder options" }).click();
  await page.getByRole("menuitem", { name: "Delete folder" }).click();
  await page.getByRole("button", { name: "Delete folder" }).click();
  await expect(page.getByRole("heading", { name: "Work", level: 1 })).toBeVisible();
  await expect(card(page, "Launch plan")).toBeVisible();

  await page.getByRole("button", { name: "Folder options" }).click();
  await page.getByRole("menuitem", { name: "Delete folder" }).click();
  await page.getByRole("button", { name: "Delete folder" }).click();
  await expect(sidebar.getByRole("button", { name: /^Work/ })).toHaveCount(0);
  await expect(card(page, "Launch plan")).toBeVisible();
});

test("stars follow the account, including ones an earlier release kept in the browser", async ({
  browser,
  request,
}) => {
  const user = await makeUser(request, "Star");
  await titled(request, user, "Old favourite", "a");
  const olderId = await titled(request, user, "Starred before", "b");

  const first = await newLoggedInPage(browser, user);
  await first.addInitScript(
    ([key, id]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, JSON.stringify([id]));
        sessionStorage.setItem("seeded", "yes");
      }
    },
    [`converge.starred.${String(user.record._id)}`, olderId] as const,
  );
  await first.goto("/dashboard");
  await expect(
    first.getByRole("button", { name: "Remove Starred before from starred" }),
  ).toBeVisible();
  await first.getByRole("button", { name: "Star Old favourite" }).click();
  await expect(
    first.getByRole("button", { name: "Remove Old favourite from starred" }),
  ).toBeVisible();

  // Another browser, same person.
  const second = await newLoggedInPage(browser, user);
  await second.goto("/dashboard?view=starred");
  await expect(card(second, "Old favourite")).toBeVisible();
  await expect(card(second, "Starred before")).toBeVisible();
});

test("archive, recently opened and search that finds part of a word in the text", async ({
  browser,
  request,
}) => {
  const user = await makeUser(request, "Rae");
  await titled(request, user, "Minutes", "We agreed to order the zeppelin.");
  await titled(request, user, "Shopping", "milk");
  const page = await newLoggedInPage(browser, user);
  await page.goto("/dashboard");

  await page.getByLabel("Search documents").fill("zepp");
  await expect(card(page, "Minutes")).toBeVisible();
  await expect(card(page, "Shopping")).toHaveCount(0);
  await expect(page.locator(".cv-snippet")).toContainText("order the zeppelin");
  await page.getByLabel("Search documents").fill("");

  await cardAction(page, "Shopping", "Archive");
  await expect(card(page, "Shopping")).toHaveCount(0);
  await page.getByRole("tab", { name: "Archived" }).click();
  await expect(card(page, "Shopping")).toBeVisible();
  await cardAction(page, "Shopping", "Unarchive");
  await expect(page.getByText("Nothing archived")).toBeVisible();

  await page.getByRole("tab", { name: "Recent" }).click();
  await expect(page.getByText("Nothing opened yet")).toBeVisible();
  await page.getByRole("tab", { name: "All" }).click();
  await card(page, "Minutes").click();
  await expect(page.locator('.ql-editor[contenteditable="true"]')).toBeVisible();
  await page.getByRole("button", { name: "Back to dashboard" }).click();
  await expect(page.getByRole("region", { name: "Recently opened" })).toContainText("Minutes");

  // The command palette searches the same way, from anywhere.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search documents or type a command" }).fill("zepp");
  await expect(page.getByRole("option", { name: /Minutes/ })).toBeVisible();
});
