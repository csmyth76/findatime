import { expect, test } from "@playwright/test";
import { asMap, clearReply, d1, d2, HTML_NAME, reply, thread, weekday } from "./data.ts";
import { create, eventId, makeEvent, person, toConfirm } from "./ui.ts";

test("picking dates by hand makes an event, and a tapped time is saved", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("manual-toggle").click();
  const form = page.locator("#create-form");
  await form.getByLabel("Event name").fill("Picked by hand");
  await page.locator("#cal button:enabled").first().click();
  await form.getByRole("button", { name: "Create event" }).click();
  await page.waitForURL(/\/e\//);
  await expect(page.getByRole("heading", { name: "Picked by hand" })).toBeVisible();

  await page.getByPlaceholder("Your name").fill("Nell");
  await page.getByRole("button", { name: "Continue" }).click();
  const cells = page.locator("#my-grid .c");
  for (const i of [0, 1]) { await cells.nth(i).scrollIntoViewIfNeeded(); await cells.nth(i).click(); }
  await expect(page.getByText("Saved.")).toBeVisible();
  const data = await (await page.request.get(`/api/events/${eventId(page)}`)).json();
  expect(asMap(data).Nell).toMatch(/^220+$/);
  await expect(page.getByTestId("best")).toContainText("1 of 1");
  // Tapping again clears it.
  await cells.nth(0).click();
  await expect.poll(async () => asMap(await (await page.request.get(`/api/events/${eventId(page)}`)).json()).Nell).toMatch(/^020+$/);
});

test("a name typed once is used on the next event, and Not you? asks again", async ({ page }) => {
  const a = await makeEvent(page, { name: "First", dates: [d1, d2], start_min: 540, end_min: 720, duration_min: 60 }, {});
  const b = await makeEvent(page, { name: "Second", dates: [d1, d2], start_min: 540, end_min: 720, duration_min: 60 }, {});
  await page.goto(`/e/${a}`);
  await page.getByPlaceholder("Your name").fill("Rae");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Adding times as Rae.")).toBeVisible();

  await page.goto(`/e/${b}`);
  await expect(page.getByText("Adding times as Rae.")).toBeVisible();
  await expect(page.getByPlaceholder("Your name")).toBeHidden();
  await page.locator("#my-grid .c").first().click();
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(asMap(await (await page.request.get(`/api/events/${b}`)).json()).Rae).toMatch(/^20+$/);

  await page.getByRole("button", { name: "Not you?" }).click();
  await expect(page.getByPlaceholder("Your name")).toBeVisible();
  await page.reload();
  await expect(page.getByPlaceholder("Your name")).toBeVisible();
});

test("an event made before this change still opens, with the best time first", async ({ page }) => {
  // "1" is the old "if needed" answer.
  const id = await makeEvent(page, { name: "Old event", dates: [d1, d2], start_min: 540, end_min: 720, duration_min: 60 },
    { Ola: "222000222000", Pat: "000000022200", Quinn: "000000011000" });
  await page.goto(`/e/${id}`);
  await expect(page.getByRole("heading", { name: "Old event" })).toBeVisible();
  const first = page.getByTestId("best").locator("li").first();
  await expect(first).toContainText(weekday(d2));
  await expect(first).toContainText("9:30 AM");
  await expect(first).toContainText("3 of 3");
  await expect(first).toContainText("Quinn"); // named as "if needed"
});

test("a link to an event that doesn't exist says so", async ({ page }) => {
  await page.goto("/e/doesnotexist");
  await expect(page.getByText(/wasn't found|not found/i)).toBeVisible();
});

test("HTML in names and messages shows as text", async ({ page }) => {
  const r = clearReply(), text = `${HTML_NAME}: ${thread}`;
  r.people[0]!.name = HTML_NAME;
  r.people[0]!.free.forEach((f) => { f.quote = text.split("\n")[0]!; });
  r.people[1]!.unclear.push({ quote: HTML_NAME, reason: HTML_NAME });
  r.event.name = HTML_NAME;
  await toConfirm(page, r, text);
  await person(page, HTML_NAME);
  await expect(page.getByTestId("confirm").locator("img[src=x]")).toHaveCount(0);
  await create(page);
  await expect(page.getByRole("heading", { name: HTML_NAME })).toBeVisible();
  // A time only the first person can make: 6 PM on the first day. Tapping it lists who can.
  await page.locator('#my-grid [data-i="2"]').click();
  await expect(page.locator("#cell-info")).toContainText(HTML_NAME);
  // With no times left, they're listed as missing.
  await page.request.put(`/api/events/${eventId(page)}/responses`, { data: { name: HTML_NAME, avail: "0".repeat(20) } });
  await page.reload();
  await expect(page.getByTestId("best")).toContainText(`missing: ${HTML_NAME}`);
  await expect(page.locator("img[src=x]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
});

test("a renamed, removed person is saved that way", async ({ page }) => {
  await toConfirm(page, reply(), thread);
  for (const name of ["Sam", "Lee", "Ana"])
    await (await person(page, name)).getByRole("button", { name: new RegExp(`remove ${name}|remove person`, "i") }).click();
  const field = (await person(page, "Devon")).getByTestId("person-name");
  await (await field.evaluate((e) => e instanceof HTMLInputElement) ? field : field.locator("input")).fill("Devon K");
  expect(Object.keys(asMap(await create(page))).sort()).toEqual(["Devon K", "Maya"]);
});

/** Saves a person as if their times came from a pasted chat. */
async function fromChat(page: import("@playwright/test").Page, id: string, name: string, avail: string) {
  expect((await page.request.put(`/api/events/${id}/responses`, { data: { name, avail, checked: false } })).ok()).toBe(true);
}
const checkedOf = async (page: import("@playwright/test").Page, id: string) =>
  Object.fromEntries(((await (await page.request.get(`/api/events/${id}`)).json()).responses as { name: string; checked: boolean }[]).map((r) => [r.name, r.checked]));

test("someone from the chat taps their name, sees what the chat said, and checks it", async ({ page }) => {
  const id = await makeEvent(page, { name: "Chat dinner", dates: [d1, d2], start_min: 540, end_min: 720, duration_min: 60 }, {});
  await fromChat(page, id, "Maya", "222000000000");
  await page.goto(`/e/${id}`);
  await expect(page.locator("#unchecked-note")).toContainText("not checked yet: Maya");
  await page.getByTestId("pick-names").getByRole("button", { name: /Maya/ }).click();
  await expect(page.getByTestId("from-chat")).toContainText("From the group chat:");
  await expect(page.getByTestId("from-chat")).toContainText("9-10:30 AM");
  await page.getByRole("button", { name: "These are right" }).click();
  await expect.poll(() => checkedOf(page, id)).toEqual({ Maya: true });
  await expect(page.locator("#unchecked-note")).toBeHidden();
});

test("a typed name close to someone else's asks first, so no one is counted twice", async ({ page }) => {
  const id = await makeEvent(page, { name: "Close names", dates: [d1, d2], start_min: 540, end_min: 720, duration_min: 60 }, {});
  await fromChat(page, id, "Chris", "222000000000");
  await page.goto(`/e/${id}`);
  await page.getByPlaceholder("Your name").fill("chris s");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Are you Chris from the chat?")).toBeVisible();
  await page.getByRole("button", { name: "Yes, that's me" }).click();
  await expect(page.getByText("Adding times as Chris.")).toBeVisible();

  await page.getByRole("button", { name: "Not you?" }).click();
  await page.getByPlaceholder("Your name").fill("Chris S");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "No, I'm someone else" }).click();
  await expect(page.getByText("Adding times as Chris S.")).toBeVisible();
});

test("the organizer says which one they are, and phone numbers stay off the event page", async ({ page }) => {
  const r = clearReply();
  r.people[1]!.name = "+1 (555) 201-4417";
  await toConfirm(page, r, thread);
  await expect(page.getByText("This shows as Someone (…4417) unless you type a name.")).toBeVisible();
  await page.getByTestId("c-me").selectOption({ label: "Maya" });
  await create(page);
  await expect(page.getByText("Adding times as Maya.")).toBeVisible();
  expect(await checkedOf(page, eventId(page))).toEqual({ Maya: true, "Someone (…4417)": false });
  await expect(page.locator("body")).not.toContainText("555");
});

test("the organizer picks a theme, and everyone who opens the link sees it", async ({ page }) => {
  await toConfirm(page, clearReply(), thread);
  await page.getByTestId("c-theme").selectOption({ label: "D&D" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dnd");
  await create(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dnd");
  // A new visitor, with nothing remembered, sees the same theme.
  const other = await page.context().browser()!.newPage();
  await other.goto(page.url());
  await expect(other.locator("html")).toHaveAttribute("data-theme", "dnd");
  await other.close();
});

test("a theme link opens the home page in that theme", async ({ page }) => {
  await page.goto("/?theme=skating");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "skating");
  await page.goto("/?theme=nonsense");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "classic");
});

test("the two ways to start sit side by side at the top", async ({ page }) => {
  await page.goto("/");
  const chat = page.getByRole("button", { name: "From a group chat" }), mine = page.getByRole("button", { name: "Pick dates myself" });
  await expect(chat).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("paste-input")).toBeVisible();
  await mine.click();
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("paste-input")).toBeHidden();
  await expect(page.locator("#cal")).toBeVisible();
  await chat.click();
  await expect(page.getByTestId("paste-input")).toBeVisible();
  await expect(page.locator("#cal")).toBeHidden();
});
