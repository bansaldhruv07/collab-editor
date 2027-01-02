import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";

export const API = "http://localhost:5055/api";

export interface TestUser {
  token: string;
  record: Record<string, unknown>;
  email: string;
}

let counter = 0;
export async function makeUser(request: APIRequestContext, name: string): Promise<TestUser> {
  counter += 1;
  const email = `${name.toLowerCase()}${String(counter)}-${String(Date.now())}@e2e.test`;
  const res = await request.post(`${API}/auth/register`, {
    data: { name, email, password: "password123" },
  });
  expect(res.ok()).toBeTruthy();
  const record = (await res.json()) as Record<string, unknown>;
  return { token: record.token as string, record, email };
}

export async function makeDocument(
  request: APIRequestContext,
  owner: TestUser,
  others: TestUser[],
  text: string,
): Promise<string> {
  const headers = { Authorization: `Bearer ${owner.token}` };
  const created = await request.post(`${API}/documents`, { headers, data: { title: "E2E" } });
  const id = ((await created.json()) as { _id: string })._id;
  await request.put(`${API}/documents/${id}/content`, {
    headers,
    data: { content: JSON.stringify({ ops: [{ insert: `${text}\n` }] }) },
  });
  for (const other of others) {
    await request.post(`${API}/documents/${id}/collaborators`, {
      headers,
      data: { email: other.email },
    });
  }
  return id;
}

/** A fresh browser context (its own storage and socket) already logged in as `user`. */
export async function newLoggedInPage(browser: Browser, user: TestUser): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript(
    ({ token, record }) => {
      localStorage.setItem("token", token);
      localStorage.setItem("user", JSON.stringify(record));
    },
    { token: user.token, record: user.record },
  );
  return context.newPage();
}

export async function openDocument(page: Page, documentId: string): Promise<void> {
  await page.goto(`/document/${documentId}`);
  await expect(page.locator('.ql-editor[contenteditable="true"]')).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
}

export async function openEditor(
  browser: Browser,
  user: TestUser,
  documentId: string,
): Promise<Page> {
  const page = await newLoggedInPage(browser, user);
  await openDocument(page, documentId);
  return page;
}

/**
 * An editor whose real-time connection the test can cut and restore. Playwright's `setOffline` does not drop a
 * WebSocket that is already open, so this intercepts the socket itself: going offline closes the live
 * connection and refuses every reconnection attempt until going back online.
 */
export async function openEditorWithNetworkControl(
  browser: Browser,
  user: TestUser,
  documentId: string,
) {
  const page = await newLoggedInPage(browser, user);
  let online = true;
  const open: { close: () => void }[] = [];
  const started = Date.now();
  /** Timestamped record of every connection attempt, printed when a test needs to explain itself. */
  const log: string[] = [];
  const note = (message: string) =>
    log.push(`${String(Date.now() - started).padStart(6)} ms  ${message}`);
  page.on("console", (message) =>
    note(`browser console ${message.type()}: ${message.text().slice(0, 160)}`),
  );
  page.on("pageerror", (error) => note(`browser error: ${error.message.slice(0, 160)}`));
  await page.routeWebSocket(/socket\.io/, (ws) => {
    note(`connection attempt (${online ? "allowed" : "refused"})`);
    if (!online) {
      void ws.close();
      return;
    }
    const server = ws.connectToServer();
    ws.onClose(() => note("page-side socket closed"));
    // Both ends: closing only the page's leaves the server believing the person is still there until its ping times out.
    open.push({
      close: () => {
        void ws.close();
        void server.close();
      },
    });
  });
  await openDocument(page, documentId);
  return {
    page,
    log,
    goOffline: () => {
      online = false;
      note("--- network cut");
      open.splice(0).forEach((socket) => {
        socket.close();
      });
    },
    goOnline: () => {
      online = true;
      note("--- network restored");
    },
  };
}

/** The document text, without the coloured remote-cursor overlays the editor draws inside the same element. */
export const documentText = (page: Page): Promise<string> =>
  page.locator(".ql-editor").evaluate((editor) => {
    const copy = editor.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[data-cursor-id],[data-selection-id]").forEach((node) => {
      node.remove();
    });
    return copy.innerText.replace(/\s+$/, "");
  });
