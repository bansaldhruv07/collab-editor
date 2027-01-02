import { expect, test, type Page } from "@playwright/test";
import { makeDocument, makeUser, openEditor } from "./helpers";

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
