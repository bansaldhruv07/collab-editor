import { expect, test } from "@playwright/test";

const converged = "Everyone has exactly the same document.";
const editorOf = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("region", { name: `${name}'s editor` }).locator(".ql-editor");

test("the landing page is public and links to the playground", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Never lose a word");
  await expect(page.getByText("NOT MEASURED yet")).toBeVisible();
  await page.getByRole("link", { name: "Try the network playground" }).click();
  await expect(page).toHaveURL(/\/playground$/);
});

test("playground: two edits at the same instant over a slow network both survive and the editors converge", async ({
  page,
}) => {
  await page.goto("/playground");
  await expect(page.getByText(converged)).toBeVisible();
  await expect(editorOf(page, "Alice")).toContainText("The quick brown fox.");

  await page.getByRole("button", { name: "Slow (1 s)" }).click();
  await page.getByRole("button", { name: "Type at the same instant" }).click();
  await expect(page.getByText("Messages are still on their way.")).toBeVisible();
  await expect(page.getByText(converged)).toBeVisible({ timeout: 20_000 });

  const alice = await editorOf(page, "Alice").innerText();
  const bob = await editorOf(page, "Bob").innerText();
  expect(alice).toBe(bob);
  expect(alice).toContain("ALICE");
  expect(alice).toContain("BOB");
  await expect(page.getByText(/transforming it past 1 edit/).first()).toBeVisible();
});

test("playground: an offline person's edits are kept and merged when they come back", async ({
  page,
}) => {
  await page.goto("/playground");
  await expect(page.getByText(converged)).toBeVisible();
  await page.getByRole("checkbox", { name: "Offline" }).last().check(); // Bob
  await editorOf(page, "Bob").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Bob typed this offline.");
  await editorOf(page, "Alice").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Alice: ");
  await expect(page.getByText(/Someone is offline/)).toBeVisible();

  await page.getByRole("checkbox", { name: "Offline" }).last().uncheck();
  await expect(page.getByText(converged)).toBeVisible({ timeout: 30_000 });
  for (const name of ["Alice", "Bob"]) {
    await expect(editorOf(page, name)).toContainText("Alice: ");
    await expect(editorOf(page, name)).toContainText("Bob typed this offline.");
  }
});

test("playground: chaos (loss, duplicates, reordering) still ends identical", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/playground");
  await expect(page.getByText(converged)).toBeVisible();
  await page.getByRole("button", { name: "Chaos" }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Type at the same instant" }).click();
    await page.waitForTimeout(300);
  }
  await page.getByRole("button", { name: "Perfect" }).click(); // let the retries get through
  await expect(page.getByText(converged)).toBeVisible({ timeout: 90_000 });
  expect(await editorOf(page, "Alice").innerText()).toBe(await editorOf(page, "Bob").innerText());
});

test("playground: each editor stays inside its card (the page's big editor padding must not leak in)", async ({
  page,
}) => {
  await page.goto("/playground");
  await expect(page.getByText(converged)).toBeVisible();
  for (const name of ["Alice", "Bob"]) {
    const panel = page.getByRole("region", { name: `${name}'s editor` });
    const container = panel.locator(".ql-container");
    const outer = await panel.boundingBox();
    const inner = await container.boundingBox();
    expect(outer).not.toBeNull();
    expect(inner).not.toBeNull();
    expect((inner?.y ?? 0) + (inner?.height ?? 0)).toBeLessThanOrEqual(
      (outer?.y ?? 0) + (outer?.height ?? 0),
    );
  }
});
