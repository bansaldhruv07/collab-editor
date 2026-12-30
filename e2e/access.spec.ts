import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

const API = "http://localhost:5055/api";

interface TestUser {
  token: string;
  record: Record<string, unknown>;
  email: string;
  id: string;
}

let counter = 0;
async function makeUser(request: APIRequestContext, name: string): Promise<TestUser> {
  counter += 1;
  const email = `${name.toLowerCase()}${String(counter)}-${String(Date.now())}@e2e.test`;
  const res = await request.post(`${API}/auth/register`, {
    data: { name, email, password: "password123" },
  });
  expect(res.ok()).toBeTruthy();
  const record = (await res.json()) as Record<string, unknown>;
  return { token: record.token as string, record, email, id: record._id as string };
}

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

async function makeDocument(request: APIRequestContext, owner: TestUser, text: string) {
  const created = await request.post(`${API}/documents`, {
    headers: auth(owner),
    data: { title: "Access E2E" },
  });
  const id = ((await created.json()) as { _id: string })._id;
  await request.put(`${API}/documents/${id}/content`, {
    headers: auth(owner),
    data: { content: JSON.stringify({ ops: [{ insert: `${text}\n` }] }) },
  });
  return id;
}

async function newLoggedInPage(browser: Browser, user: TestUser): Promise<Page> {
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

const editor = (page: Page) => page.locator(".ql-editor");

test("an invite link opens the document read-only, and the viewer cannot type", async ({
  browser,
  request,
}) => {
  const owner = await makeUser(request, "Olive");
  const guest = await makeUser(request, "Gus");
  const id = await makeDocument(request, owner, "Read me");
  const link = await request.post(`${API}/documents/${id}/share-links`, {
    headers: auth(owner),
    data: { role: "viewer" },
  });
  const { token } = (await link.json()) as { token: string };

  const guestPage = await newLoggedInPage(browser, guest);
  await guestPage.goto(`/join#${token}`);
  await expect(guestPage).toHaveURL(new RegExp(`/document/${id}$`)); // and the secret is no longer in the address
  await expect(guestPage.getByText("Read me")).toBeVisible();
  await expect(guestPage.getByText("View only")).toBeVisible();
  await expect(editor(guestPage)).toHaveAttribute("contenteditable", "false");
  await expect(guestPage.locator(".ql-toolbar")).toBeHidden();

  // Typing goes nowhere, here or on the server.
  await editor(guestPage).click();
  await guestPage.keyboard.type("INTRUDER");
  await expect(guestPage.getByText("INTRUDER")).toHaveCount(0);

  // The owner's typing still reaches the viewer live.
  const ownerPage = await newLoggedInPage(browser, owner);
  await ownerPage.goto(`/document/${id}`);
  await expect(editor(ownerPage)).toHaveAttribute("contenteditable", "true");
  await editor(ownerPage).click();
  await ownerPage.keyboard.press("Control+End");
  await ownerPage.keyboard.type(" and so is this");
  await expect(guestPage.getByText("and so is this")).toBeVisible();

  const stored = await request.get(`${API}/documents/${id}`, { headers: auth(guest) });
  expect(JSON.stringify(await stored.json())).not.toContain("INTRUDER");
});

test("changing someone's role takes effect in their open tab, without a reload", async ({
  browser,
  request,
}) => {
  const owner = await makeUser(request, "Olga");
  const friend = await makeUser(request, "Finn");
  const id = await makeDocument(request, owner, "Shared");
  await request.post(`${API}/documents/${id}/collaborators`, {
    headers: auth(owner),
    data: { email: friend.email, role: "editor" },
  });

  const page = await newLoggedInPage(browser, friend);
  await page.goto(`/document/${id}`);
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");

  await request.patch(`${API}/documents/${id}/collaborators/${friend.id}`, {
    headers: auth(owner),
    data: { role: "viewer" },
  });
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await expect(page.getByText("View only")).toBeVisible();

  await request.patch(`${API}/documents/${id}/collaborators/${friend.id}`, {
    headers: auth(owner),
    data: { role: "editor" },
  });
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  await expect(page.getByText("View only")).toHaveCount(0);
});

test("someone who is signed out signs in and lands in the document the link points to", async ({
  browser,
  request,
}) => {
  const owner = await makeUser(request, "Opal");
  const guest = await makeUser(request, "Gail");
  const id = await makeDocument(request, owner, "Welcome");
  const link = await request.post(`${API}/documents/${id}/share-links`, {
    headers: auth(owner),
    data: { role: "viewer" },
  });
  const { token } = (await link.json()) as { token: string };

  const page = await (await browser.newContext()).newPage();
  await page.goto(`/join#${token}`);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email address").fill(guest.email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(new RegExp(`/document/${id}$`));
  await expect(page.getByText("Welcome")).toBeVisible();
});
