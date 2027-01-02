import { expect, test, type Page } from "@playwright/test";
import {
  API,
  documentText,
  makeDocument,
  makeUser,
  openEditor,
  openEditorWithNetworkControl,
} from "./helpers";

async function expectAllEqual(
  pages: Page[],
  mustContain: string[],
  timeoutMs = 15_000,
): Promise<string> {
  await expect
    .poll(
      async () => {
        const texts = await Promise.all(pages.map(documentText));
        const same = texts.every((text) => text === texts[0]);
        return same && mustContain.every((part) => texts[0]?.includes(part))
          ? "converged"
          : texts.join(" | ");
      },
      { timeout: timeoutMs, intervals: [200, 300, 500] },
    )
    .toBe("converged");
  const [first] = pages;
  if (!first) throw new Error("expectAllEqual needs at least one page");
  return documentText(first);
}

test.describe("real-time sync in real browsers", () => {
  test("two people typing at the same instant end with identical text", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    const id = await makeDocument(request, alice, [bob], "Hello");
    const [a, b] = [await openEditor(browser, alice, id), await openEditor(browser, bob, id)];

    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+End");
    await b.locator(".ql-editor").click();
    await b.keyboard.press("Control+Home");
    await Promise.all([
      a.keyboard.type(" Alice here", { delay: 25 }),
      b.keyboard.type("Bob says: ", { delay: 25 }),
    ]);

    const text = await expectAllEqual([a, b], ["Alice here", "Bob says: "]);
    // Exactly this and nothing else: no stray characters, no lost edits, no cursor labels turned into text.
    expect(text).toBe("Bob says: Hello Alice here");
  });

  test("three people typing at once all converge", async ({ browser, request }) => {
    const ann = await makeUser(request, "Ann");
    const ben = await makeUser(request, "Ben");
    const cat = await makeUser(request, "Cat");
    const id = await makeDocument(request, ann, [ben, cat], "one two three");
    const annPage = await openEditor(browser, ann, id);
    const benPage = await openEditor(browser, ben, id);
    const catPage = await openEditor(browser, cat, id);
    const pages = [annPage, benPage, catPage];

    // Each person types a distinct word, one at the start and two at the end of the document.
    const plan = [
      { page: annPage, caret: "Control+Home", word: "AAAA-" },
      { page: benPage, caret: "Control+End", word: "-BBBB" },
      { page: catPage, caret: "Control+End", word: "-CCCC" },
    ];
    for (const { page, caret } of plan) {
      await page.locator(".ql-editor").click();
      await page.keyboard.press(caret);
    }
    await Promise.all(plan.map(({ page, word }) => page.keyboard.type(word, { delay: 30 })));

    // Ben and Cat type at the same spot, so their letters may interleave (the words are not promised to stay whole).
    // What is promised: everyone has the same text, and no keystroke is lost or doubled.
    const letters = (text: string) => Array.from(text).sort().join("");
    await expect
      .poll(
        async () => {
          const texts = await Promise.all(pages.map(documentText));
          return texts.every((text) => text === texts[0])
            ? letters(texts[0] ?? "")
            : texts.join(" | ");
        },
        { timeout: 15_000, intervals: [200, 300, 500] },
      )
      .toBe(letters(`one two three${plan.map(({ word }) => word).join("")}`));
    // Ann typed somewhere else, so that word is untouched by the other two.
    expect(await documentText(annPage)).toContain("AAAA-one two three");
  });

  test("undo takes back only my own typing, never someone else's", async ({ browser, request }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    const id = await makeDocument(request, alice, [bob], "base");
    const [a, b] = [await openEditor(browser, alice, id), await openEditor(browser, bob, id)];

    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+Home");
    await a.keyboard.type("A1 ", { delay: 20 });
    await expectAllEqual([a, b], ["A1 "]);
    await b.locator(".ql-editor").click();
    await b.keyboard.press("Control+End");
    await b.keyboard.type(" B1", { delay: 20 });
    await expectAllEqual([a, b], ["A1 ", " B1"]);
    await a.waitForTimeout(1200); // Quill groups typing that happens within a second into one undo step

    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+z");
    expect(await expectAllEqual([a, b], [" B1"])).toBe("base B1"); // Alice's A1 is gone, Bob's B1 is not

    await a.keyboard.press("Control+z"); // nothing of Alice's is left to undo: must not remove Bob's text or the original
    await a.waitForTimeout(500);
    expect(await expectAllEqual([a, b], [" B1"])).toBe("base B1");

    await a.keyboard.press("Control+Shift+z"); // redo brings back her own typing
    expect(await expectAllEqual([a, b], ["A1 ", " B1"])).toBe("A1 base B1");
  });

  test("edits survive: the saved document equals what everyone sees", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    const id = await makeDocument(request, alice, [bob], "base");
    const [a, b] = [await openEditor(browser, alice, id), await openEditor(browser, bob, id)];
    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+End");
    await a.keyboard.type(" persisted", { delay: 20 });
    await expectAllEqual([a, b], [" persisted"]);

    await a.goto("/dashboard"); // leaving the page makes the server save immediately
    await b.goto("/dashboard");
    await expect
      .poll(async () => {
        const res = await request.get(`${API}/documents/${id}`, {
          headers: { Authorization: `Bearer ${alice.token}` },
        });
        return ((await res.json()) as { content: string }).content;
      })
      .toContain("persisted");
  });

  test("edits typed while offline are kept and merged after reconnecting", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    test.setTimeout(120_000); // includes waiting out the client's 8 s connect timeout
    const id = await makeDocument(request, alice, [bob], "middle");
    const {
      page: a,
      log,
      goOffline,
      goOnline,
    } = await openEditorWithNetworkControl(browser, alice, id);
    const b = await openEditor(browser, bob, id);

    goOffline();
    await expect(a.getByText("Offline, edits kept")).toBeVisible();
    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+End");
    await a.keyboard.type(" [typed offline]", { delay: 15 });
    await b.locator(".ql-editor").click();
    await b.keyboard.press("Control+Home");
    await b.keyboard.type("[typed online] ", { delay: 15 });
    await expect(a.getByText("Offline, edits kept")).toBeVisible(); // still offline, nothing lost

    goOnline();
    // The first reconnect attempt after the cut hangs until the client's 8 s connect timeout, then the next succeeds.
    let text = "";
    try {
      text = await expectAllEqual([a, b], ["[typed offline]", "[typed online]"], 30_000);
    } finally {
      // Attached to the report, so a failure explains itself (every connection attempt and when it happened).
      await test.info().attach("offline-editor-connection-log", {
        body: log.join("\n"),
        contentType: "text/plain",
      });
    }
    expect(text).toBe("[typed online] middle [typed offline]");
    await expect(a.getByText("Saved", { exact: true })).toBeVisible();
  });

  test("remote cursors are drawn outside the editable text and follow other people's typing", async ({
    browser,
    request,
  }) => {
    const alice = await makeUser(request, "Alice");
    const bob = await makeUser(request, "Bob");
    const id = await makeDocument(request, alice, [bob], "some shared text");
    const a = await openEditor(browser, alice, id);
    const b = await openEditor(browser, bob, id);

    await a.locator(".ql-editor").click();
    await a.keyboard.press("Control+End");
    const aliceCursor = b.locator(".remote-cursor-layer [data-cursor-id]");
    await expect(aliceCursor).toBeVisible();
    // Not inside Quill's editable area, where it could be mistaken for document content.
    await expect(b.locator(".ql-editor [data-cursor-id]")).toHaveCount(0);

    const before = await aliceCursor.evaluate((el) => el.getBoundingClientRect().left);
    await b.locator(".ql-editor").click();
    await b.keyboard.press("Control+Home");
    await b.keyboard.type("XXXXXXXXXX", { delay: 15 }); // ten characters in front of Alice's caret
    await expect
      .poll(() => aliceCursor.evaluate((el) => el.getBoundingClientRect().left))
      .toBeGreaterThan(before + 20);
    expect(await documentText(a)).toBe("XXXXXXXXXXsome shared text");
  });
});
