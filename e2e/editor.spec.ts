import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { API, makeDocument, makeUser, openEditor, openEditorWithNetworkControl } from "./helpers";

const editor = (page: Page) => page.locator(".ql-editor");
/** Puts the caret at the end of the document. */
const toEnd = async (page: Page) => {
  await editor(page).click();
  await page.keyboard.press("Control+End");
};

test("blocks made with the slash menu, autofill and shortcuts reach the other person", async ({
  browser,
  request,
}) => {
  const ana = await makeUser(request, "Ana");
  const ben = await makeUser(request, "Ben");
  const id = await makeDocument(request, ana, [ben], "Start");
  const a = await openEditor(browser, ana, id);
  const b = await openEditor(browser, ben, id);

  await toEnd(a);
  await a.keyboard.press("Enter");

  // The menu filters as you type and Enter chooses, without the editor seeing that Enter.
  await a.keyboard.type("/head");
  const menu = a.getByRole("listbox", { name: "Insert a block" });
  await expect(menu.getByRole("option")).toHaveCount(3);
  await a.keyboard.press("ArrowDown");
  await a.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await a.keyboard.type("Plan");
  await expect(editor(b).locator("h2")).toHaveText("Plan");
  await expect(editor(a)).not.toContainText("/head");

  await a.keyboard.press("Enter");
  await a.keyboard.type("[ ] milk");
  await expect(editor(b).locator('li[data-list="unchecked"]')).toHaveText("milk");
  // The box itself can be clicked, and the other person sees the tick.
  // (It is drawn by a pseudo-element at the start of the line, so it is clicked by position.)
  await editor(a)
    .locator('li[data-list="unchecked"]')
    .click({ position: { x: 8, y: 14 } });
  await expect(editor(b).locator('li[data-list="checked"]')).toHaveText("milk");

  await toEnd(a);
  await a.keyboard.press("Enter");
  await a.keyboard.press("Enter"); // leaves the list
  await a.keyboard.type("/divider");
  await a.keyboard.press("Enter");
  await expect(editor(b).locator("hr")).toHaveCount(1);

  await a.keyboard.type("centred");
  await a.keyboard.press("Control+Shift+8");
  await expect(editor(b).locator('li[data-list="bullet"]')).toHaveText("centred");
  await a.keyboard.press("Control+Shift+K"); // no selection: nothing happens, and no command palette
  await expect(a.getByRole("combobox", { name: "Search documents or type a command" })).toHaveCount(
    0,
  );

  // Escape closes the menu and leaves the text as typed.
  await a.keyboard.type(" /qu");
  await expect(menu).toBeVisible();
  await a.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(editor(b)).toContainText("centred /qu");
});

test("the selection bar formats the selected words and focus mode offers full screen", async ({
  browser,
  request,
}) => {
  const ana = await makeUser(request, "Ana");
  const id = await makeDocument(request, ana, [], "select me");
  const page = await openEditor(browser, ana, id);

  await editor(page).locator("p").first().click({ clickCount: 3 });
  const bar = page.getByRole("toolbar", { name: "Selection formatting" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Bold" }).click();
  await expect(editor(page).locator("strong")).toHaveText("select me");
  await expect(bar.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(bar).toHaveCount(0);

  await page.keyboard.press("Control+Shift+F");
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await page.getByRole("button", { name: "Exit focus" }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAIAAABM5OhcAAAA4UlEQVR42u3SQQ0AAAjEsNOBbT4IwAIvmtTAklgqCUwMJsbEYGIwMZgYTIyJwcRgYjAxmBgTg4nBxGBiMDEmBhODicHEYGJMDCYGE4OJwcSYGEwMJgYTg4kxMZgYTAwmBhNjYjAxmBhMDCbGxGBiMDGYGEyMicHEYGIwMZgYE4OJwcRgYjAxJgYTg4nBxGBiTAwmBhODicHEmBhMDCYGE4OJMTGYGEwMJgYTY2IwMZgYTAwmxsRgYjAxmBhMjInBxGBiMDGYGBODicHEYGIwMSYGE4OJwcRgYkwMJoZuDH2RAXwYtiKaAAAAAElFTkSuQmCC",
  "base64",
);

test("images are uploaded, resized, described, pasted, and hidden from everyone else", async ({
  browser,
  request,
}) => {
  const ana = await makeUser(request, "Ana");
  const ben = await makeUser(request, "Ben");
  const id = await makeDocument(request, ana, [ben], "Pictures");
  const a = await openEditor(browser, ana, id);
  const b = await openEditor(browser, ben, id);
  await toEnd(a);
  await a.keyboard.press("Enter");

  const chooser = a.waitForEvent("filechooser");
  await a.getByRole("button", { name: "Image", exact: true }).click();
  await (await chooser).setFiles({ name: "chart.png", mimeType: "image/png", buffer: PNG });

  // Ben's browser fetches it with Ben's sign-in and really draws it.
  const theirs = editor(b).locator("img[data-asset]");
  await expect(theirs).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => theirs.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(200);
  const assetId = (await theirs.getAttribute("data-asset")) ?? "";

  await editor(a).locator("img").click();
  const panel = a.getByRole("group", { name: "Image settings" });
  await panel.getByRole("button", { name: "Small" }).click();
  await expect(theirs).toHaveAttribute("width", "25%");
  await panel.getByLabel("Alternative text").fill("Sales chart");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(theirs).toHaveAttribute("alt", "Sales chart");

  // A picture from the clipboard is uploaded too, not written into the document as data.
  await toEnd(a);
  await editor(a).evaluate((root, base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  }, PNG.toString("base64"));
  await expect(theirs).toHaveCount(2);

  // It is still there after a reload.
  await b.reload();
  await expect(editor(b).locator('img[data-asset][src^="blob:"]')).toHaveCount(2);

  const outsider = await makeUser(request, "Oz");
  const refused = await request.get(`${API}/assets/${assetId}`, {
    headers: { Authorization: `Bearer ${outsider.token}` },
  });
  expect(refused.status()).toBe(404);
  expect((await request.get(`${API}/assets/${assetId}`)).status()).toBe(401);

  // The exported page carries the pictures inside it.
  await a.getByRole("button", { name: "Export" }).click();
  const download = a.waitForEvent("download");
  await a.getByRole("dialog").getByText("HTML", { exact: true }).click();
  await a.getByRole("button", { name: "Download .html" }).click();
  const html = readFileSync(await (await download).path(), "utf8");
  expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(2);
  expect(html).toContain('alt="Sales chart"');
});

const cells = (page: Page) =>
  editor(page)
    .locator("tr")
    .evaluateAll((rows: HTMLTableRowElement[]) =>
      rows.map((row) => Array.from(row.cells, (cell) => cell.textContent)),
    );

test("tables: typing, Tab, new rows and columns, and two people changing the shape at once", async ({
  browser,
  request,
}) => {
  const ana = await makeUser(request, "Ana");
  const ben = await makeUser(request, "Ben");
  const id = await makeDocument(request, ana, [ben], "Numbers");
  const a = await openEditor(browser, ana, id);
  const other = await openEditorWithNetworkControl(browser, ben, id);
  const b = other.page;

  await toEnd(a);
  await a.keyboard.press("Enter");
  await a.keyboard.type("/table");
  await a.keyboard.press("Enter");
  await a.keyboard.type("Item");
  await a.keyboard.press("Tab");
  await a.keyboard.type("Cost");
  await expect
    .poll(() => cells(b))
    .toEqual([
      ["Item", "Cost", ""],
      ["", "", ""],
      ["", "", ""],
    ]);

  const bar = a.getByRole("toolbar", { name: "Table" });
  await bar.getByRole("button", { name: "Delete column" }).click();
  await a.keyboard.press("Shift+Tab"); // still in the table, one cell back
  await expect
    .poll(() => cells(b))
    .toEqual([
      ["Item", ""],
      ["", ""],
      ["", ""],
    ]);

  // Ben adds a row while cut off; Ana adds a column meanwhile.
  await editor(b).locator("td").first().click();
  other.goOffline();
  await b
    .getByRole("toolbar", { name: "Table" })
    .getByRole("button", { name: "Row below" })
    .click();
  await editor(a).locator("td").first().click();
  await bar.getByRole("button", { name: "Column right" }).click();
  other.goOnline();
  const square = Array.from({ length: 4 }, () => 3);
  await expect.poll(async () => (await cells(a)).map((row) => row.length)).toEqual(square);
  await expect.poll(() => cells(b)).toEqual(await cells(a));

  // Several lines pasted into a cell stay in that cell.
  const last = editor(a).locator("td").last();
  await last.click();
  await last.evaluate((cell) => {
    const data = new DataTransfer();
    data.setData("text/plain", "one\ntwo\nthree");
    cell.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(editor(b).locator("td").last()).toHaveText("one two three");

  // Selecting across cells and pressing Delete empties them; the table keeps its shape.
  await editor(a).locator("td").first().click();
  await a.keyboard.press("Home");
  await editor(a)
    .locator("td")
    .nth(1)
    .click({ modifiers: ["Shift"] });
  await a.keyboard.press("Delete");
  await expect.poll(async () => (await cells(b)).map((row) => row.length)).toEqual(square);
  await expect(editor(b)).not.toContainText("Item");

  // A reload shows the same table, with no "got out of step" reload along the way.
  const before = await cells(a);
  await a.reload();
  await expect.poll(() => cells(a)).toEqual(before);
  await expect(a.getByText("out of step")).toHaveCount(0);
});
