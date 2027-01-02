import { expect, test, type Page } from "@playwright/test";
import {
  API,
  documentText,
  makeDocument,
  makeUser,
  newLoggedInPage,
  openEditor,
  openEditorWithNetworkControl,
} from "./helpers";

// One test per bug fixed in this release, with its number in the title.

/** Fires a paste at the editor, the way the clipboard would: either an image file or plain text. */
async function paste(
  page: Page,
  what: { imagePixels: [number, number] } | { text: string } | { html: string },
): Promise<void> {
  await page.evaluate(async (input) => {
    const data = new DataTransfer();
    if ("text" in input) {
      data.setData("text/plain", input.text);
    } else if ("html" in input) {
      data.setData("text/html", input.html);
    } else {
      const [width, height] = input.imagePixels;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      const noise = context.createImageData(width, height);
      // Random pixels do not compress, so the file size is predictable (about 4 bytes per pixel).
      for (let i = 0; i < noise.data.length; i += 65536) {
        crypto.getRandomValues(noise.data.subarray(i, i + 65536));
      }
      for (let i = 3; i < noise.data.length; i += 4) noise.data[i] = 255;
      context.putImageData(noise, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/png");
      });
      if (!blob) throw new Error("no image");
      data.items.add(new File([blob], "noise.png", { type: "image/png" }));
    }
    document
      .querySelector(".ql-editor")
      ?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
  }, what);
}

const editorBox = (page: Page) => page.locator(".ql-editor");

async function typeAtEnd(page: Page, text: string): Promise<void> {
  await editorBox(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

async function reloadDocument(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator('.ql-editor[contenteditable="true"]')).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
}

test.describe("pasting large content (B1)", () => {
  /**
   * B1 was a picture too big for one message closing the connection. A pasted picture file is now uploaded instead of
   * being written into the document; one that arrives written out inside pasted HTML is still refused.
   */
  test("B1: a large pasted picture is uploaded, and the text around it is kept", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const id = await makeDocument(request, alice, [], "start");
    const page = await openEditor(browser, alice, id);
    let reconnections = 0;
    page.on("websocket", () => (reconnections += 1));

    await typeAtEnd(page, " before");
    await paste(page, { imagePixels: [640, 480] });
    await expect(editorBox(page).locator('img[data-asset][src^="blob:"]')).toHaveCount(1);
    await typeAtEnd(page, " after");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    await reloadDocument(page);
    await expect(editorBox(page).locator("img[data-asset]")).toHaveCount(1);
    await expect(editorBox(page)).toContainText("start before");
    await expect(editorBox(page)).toContainText("after");
    expect(reconnections).toBeLessThanOrEqual(1); // the reload itself
  });

  test("B1: a picture too large to sync inside pasted HTML is refused with a message", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const id = await makeDocument(request, alice, [], "start");
    const page = await openEditor(browser, alice, id);
    let reconnections = 0;
    page.on("websocket", () => (reconnections += 1));

    await typeAtEnd(page, " before");
    await paste(page, { html: `<img src="data:image/png;base64,${"A".repeat(600_000)}">` });
    await expect(page.getByText(/too large/i)).toBeVisible();
    await expect(editorBox(page).locator("img")).toHaveCount(0);
    await typeAtEnd(page, " after");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    await reloadDocument(page);
    expect(await documentText(page)).toBe("start before after");
    expect(reconnections).toBeLessThanOrEqual(1);
  });

  test("B1: a small image is still accepted and saved", async ({ browser, request }) => {
    const alice = await makeUser(request, "Alice");
    const id = await makeDocument(request, alice, [], "start");
    const page = await openEditor(browser, alice, id);
    await editorBox(page).click();
    await paste(page, { imagePixels: [120, 120] });
    await expect(editorBox(page).locator("img")).toHaveCount(1);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await reloadDocument(page);
    await expect(editorBox(page).locator("img")).toHaveCount(1);
  });

  test("B1: a text paste bigger than one message is split, synced to others and saved", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    const id = await makeDocument(request, alice, [bob], "start");
    const a = await openEditor(browser, alice, id);
    const b = await openEditor(browser, bob, id);
    const big = `${"lorem ipsum ".repeat(120_000)}END-OF-PASTE`; // about 1.4 MB

    await editorBox(a).click();
    await a.keyboard.press("Control+End");
    await paste(a, { text: big });
    await expect(a.getByText("Saved", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(async () => (await documentText(b)).endsWith("END-OF-PASTE"), { timeout: 30_000 })
      .toBe(true);
    await reloadDocument(a);
    expect((await documentText(a)).length).toBeGreaterThanOrEqual(big.length);
  });
});

test("B4: a second account in the same tab does not see the first one's documents", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  await makeDocument(request, alice, [], "x");
  const page = await (await browser.newContext()).newPage();
  const signIn = async (email: string) => {
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill("password123");
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/dashboard/);
  };

  await page.goto("/login");
  await signIn(alice.email);
  await expect(page.getByRole("heading", { name: "E2E" })).toBeVisible();
  await page.locator(".cv-usercard").click();
  await page.getByRole("menuitem", { name: /sign out/i }).click();
  await signIn(bob.email);
  await expect(page.getByText("A blank desk")).toBeVisible();
  await expect(page.getByRole("heading", { name: "E2E" })).toHaveCount(0);
});

test("B4: a document just created is in the list on the way back", async ({ browser, request }) => {
  const alice = await makeUser(request, "Alice");
  await makeDocument(request, alice, [], "x");
  const page = await newLoggedInPage(browser, alice);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "E2E" })).toBeVisible();
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.getByRole("button", { name: "Use template" }).click();
  await expect(page.locator('.ql-editor[contenteditable="true"]')).toBeVisible();
  await page.getByRole("button", { name: "Back to dashboard" }).click();
  await expect(page.getByRole("heading", { name: "Untitled Document" })).toBeVisible();
});

test("B5: a wrong password says so", async ({ page, request }) => {
  const alice = await makeUser(request, "Alice");
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(alice.email);
  await page.locator('input[name="password"]').fill("not-the-password");
  await page.locator('button[type="submit"]').click();
  await expect(page.getByText(/invalid email or password/i)).toBeVisible();
});

test("B6: typing a question mark in a document does not open the shortcuts dialog", async ({
  browser,
  request,
}) => {
  const alice = await makeUser(request, "Alice");
  const id = await makeDocument(request, alice, [], "Are we done");
  const page = await openEditor(browser, alice, id);
  await typeAtEnd(page, "?");
  await expect(editorBox(page)).toContainText("Are we done?");
  await expect(page.getByRole("heading", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 800 },
]) {
  const size = `${String(viewport.width)}px`;
  test(`B7/B8: at ${size} the editor header stays put and Share is reachable`, async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const lines = Array.from({ length: 80 }, (_, i) => `Line ${String(i)}`).join("\n");
    const id = await makeDocument(request, alice, [], lines);
    const page = await openEditor(browser, alice, id);
    await page.setViewportSize(viewport);
    await page.mouse.wheel(0, 1500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);

    const share = page.getByRole("button", { name: "Share" });
    await expect(share).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
    // No two controls in the header may sit on top of each other.
    const overlaps = await page.locator("nav button:visible").evaluateAll((buttons) => {
      const boxes = buttons.map((b) => b.getBoundingClientRect());
      return boxes.flatMap((a, i) =>
        boxes
          .slice(i + 1)
          .filter(
            (b) =>
              a.left < b.right - 1 &&
              b.left < a.right - 1 &&
              a.top < b.bottom - 1 &&
              b.top < a.bottom - 1,
          ),
      ).length;
    });
    expect(overlaps).toBe(0);
  });
}

test("B9: notification text is readable in dark mode", async ({ browser, request }) => {
  const alice = await makeUser(request, "Alice");
  const bob = await makeUser(request, "Bob");
  await makeDocument(request, alice, [bob], "x");
  const page = await newLoggedInPage(browser, bob);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /switch to dark mode/i }).click();
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const message = page.getByText(/shared "E2E" with you/);
  await expect(message).toBeVisible();
  const lightness = await message.evaluate((el) => {
    const [r = 0, g = 0, b = 0] = getComputedStyle(el).color.match(/\d+/g)?.map(Number) ?? [];
    return (r + g + b) / 3;
  });
  expect(lightness).toBeGreaterThan(150); // light text on the dark panel
});

test("expired sign-in: the editor says so instead of showing 'offline' for ever", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const alice = await makeUser(request, "Alice");
  const id = await makeDocument(request, alice, [], "x");
  const { page, goOffline, goOnline } = await openEditorWithNetworkControl(browser, alice, id);
  goOffline();
  await expect(page.getByText("Reconnecting, edits kept")).toBeVisible();
  const gone = await request.delete(`${API}/users/me`, {
    headers: { Authorization: `Bearer ${alice.token}` },
    data: { password: "password123" },
  });
  expect(gone.ok()).toBeTruthy();
  goOnline();
  await expect(page.getByText("Signed out")).toBeVisible({ timeout: 30_000 });
});
