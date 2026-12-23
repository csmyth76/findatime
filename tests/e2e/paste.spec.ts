import { expect, test } from "@playwright/test";
import { asMap, clearReply, d1, d2, errors, lines, reply, saved, thread, today, weekday } from "./data.ts";
import { create, eventId, mockParse, paste, person, toConfirm } from "./ui.ts";

test("a pasted thread becomes an event with everyone's times right", async ({ page }) => {
  const sent = await mockParse(page, reply());
  await page.goto("/");
  await paste(page, thread);
  await expect(page.getByTestId("confirm")).toBeVisible();
  expect(sent).toEqual([{ text: thread, today: today() }]);

  await expect(page.getByTestId("person")).toHaveCount(5);
  const maya = await person(page, "Maya");
  await expect(maya.getByTestId("person-time")).toHaveCount(2);
  await expect(maya.getByTestId("person-time").first()).toContainText(weekday(d1));
  await expect(maya.getByTestId("person-time").first()).toContainText(/6.*9/);
  await expect(maya.getByTestId("person-time").last()).toContainText(weekday(d2));
  await expect(maya).toContainText("6-9pm or two days later 7-10pm"); // the message it came from

  await (await person(page, "Sam")).getByTestId("assumed-confirm").click();
  const made = await create(page);
  expect(made.event).toMatchObject({ name: "Board game night", dates: [d1, d2], start_min: 1020, end_min: 1320, duration_min: 60 });
  expect(asMap(made)).toEqual(saved);
  // Two people can make several hours. The earliest is the first day at 6 PM: Maya and Sam.
  const first = page.getByTestId("best").locator("li").first();
  await expect(first).toContainText(weekday(d1));
  await expect(first).toContainText("6 PM");
  await expect(first).toContainText("2 of 5");
});

test("fixing a time changes what is saved", async ({ page }) => {
  await toConfirm(page, clearReply(), thread);
  const maya = await person(page, "Maya");
  await maya.getByRole("button", { name: /^remove .* for maya/i }).first().click();
  await expect(maya.getByTestId("person-time")).toHaveCount(1);
  const made = await create(page);
  expect(asMap(made).Maya).toBe("00000000000000222222");
  expect(asMap(made).Devon).toBe(saved.Devon);
});

test("an unclear message can be settled by adding a time", async ({ page }) => {
  await toConfirm(page, { ...reply(), people: [reply().people[0]!, reply().people[3]!] }, thread);
  await (await person(page, "Lee")).getByTestId("unclear").getByRole("button", { name: "Add a time" }).click();
  const form = page.getByRole("form", { name: "Add a time for Lee" });
  await form.getByRole("combobox").nth(0).selectOption(d2);
  await form.getByRole("combobox").nth(1).selectOption("1200");
  await form.getByRole("combobox").nth(2).selectOption("1290");
  await form.getByRole("button", { name: "Add time" }).click();
  await expect((await person(page, "Lee")).getByTestId("unclear")).toHaveCount(0);
  expect(asMap(await create(page)).Lee).toBe("00000000000000002220"); // second day, 8 to 9:30 PM
});

test("an unclear message is shown with what's missing, and no time is made up", async ({ page }) => {
  const r = reply(); r.people = r.people.filter((p) => p.name !== "Sam");
  await toConfirm(page, r, thread);
  const lee = await person(page, "Lee");
  await expect(lee.getByTestId("unclear")).toContainText("maybe later in the week");
  await expect(lee.getByTestId("unclear")).toContainText("No specific time given");
  await expect(lee.getByTestId("person-time")).toHaveCount(0);
  expect(asMap(await create(page)).Lee).toBe(saved.Lee);
});

test("assumed free has to be confirmed before anything is created", async ({ page }) => {
  let created = 0;
  page.on("request", (q) => { if (q.method() === "POST" && q.url().endsWith("/api/events")) created++; });
  await toConfirm(page, reply(), thread);
  await expect(await person(page, "Sam")).toContainText("I can't do that second day");
  const button = page.getByTestId("create-event");
  if (await button.isEnabled()) await button.click();
  await page.waitForTimeout(600);
  expect(created).toBe(0);
  await expect(page.getByTestId("confirm")).toBeVisible();
  await (await person(page, "Sam")).getByTestId("assumed-confirm").click();
  expect(asMap(await create(page)).Sam).toBe(saved.Sam);
  expect(created).toBe(1);
});

for (const e of errors) test(`error ${e.code} keeps the text and offers picking by hand`, async ({ page }) => {
  await mockParse(page, { error: `Server message for ${e.code}`, code: e.code }, e.status);
  await page.goto("/");
  await paste(page, thread);
  const box = page.getByTestId("paste-error");
  await expect(box).toBeVisible();
  await expect(box).toHaveText(e.says ?? /\w/);
  await expect(page.getByTestId("paste-input")).toHaveValue(thread);
  await expect(page.getByTestId("paste-submit")).toBeEnabled();
  await expect(page.getByTestId("manual-toggle")).toBeVisible();
});

test("a dropped connection or a broken reply keeps the text", async ({ page }) => {
  await page.route("**/api/parse", (r) => r.abort());
  await page.goto("/");
  await paste(page, thread);
  await expect(page.getByTestId("paste-error")).toHaveText(/\w/);
  await expect(page.getByTestId("paste-input")).toHaveValue(thread);
  await page.unroute("**/api/parse");
  await page.route("**/api/parse", (r) => r.fulfill({ status: 500, body: "<html>oops</html>" }));
  await page.getByTestId("paste-submit").click();
  await expect(page.getByTestId("paste-error")).toHaveText(/\w/);
  await expect(page.getByTestId("paste-error")).not.toContainText("<html>");
  await expect(page.getByTestId("paste-input")).toHaveValue(thread);
});

test("an empty paste says so", async ({ page }) => {
  await mockParse(page, { error: "Nothing was pasted", code: "empty" }, 400);
  await page.goto("/");
  const button = page.getByTestId("paste-submit");
  if (await button.isEnabled()) {
    await button.click();
    await expect(page.getByTestId("paste-error")).toHaveText(/\w/);
  }
  await expect(page.getByTestId("confirm")).toBeHidden();
});

test("more than 10,000 characters says so and loses nothing", async ({ page }) => {
  await mockParse(page, { error: "Too long", code: "too_long" }, 413);
  await page.goto("/");
  const long = `${lines.maya}\n`.repeat(300).slice(0, 10_001);
  await page.getByTestId("paste-input").fill(long);
  if (await page.getByTestId("paste-submit").isEnabled()) await page.getByTestId("paste-submit").click();
  await expect(page.getByText(/too long|shorter|over the limit|10,?000/i).first()).toBeVisible();
  await expect(page.getByTestId("paste-input")).toHaveValue(long);
  await expect(page.getByTestId("confirm")).toBeHidden();
});

test("if one person's times fail to save, retrying doesn't make a second event", async ({ page }) => {
  await toConfirm(page, clearReply(), thread);
  let created = 0, failed = false;
  page.on("request", (q) => { if (q.method() === "POST" && q.url().endsWith("/api/events")) created++; });
  await page.route("**/api/events/*/responses", async (route) => {
    if (!failed && (route.request().postDataJSON() as { name: string }).name === "Devon") {
      failed = true;
      return route.fulfill({ status: 500, json: { error: "Database busy" } });
    }
    return route.continue();
  });
  await page.getByTestId("create-event").click();
  await expect(page.locator("[role=alert], [role=status], [aria-live]").filter({ hasText: /Devon/ }).first()).toBeVisible();
  await page.getByRole("button", { name: /retry|try.*again/i }).first().click();
  await page.waitForURL(/\/e\//);
  expect(created).toBe(1);
  expect(asMap(await (await page.request.get(`/api/events/${eventId(page)}`)).json())).toEqual({ Maya: saved.Maya, Devon: saved.Devon });
});

test("the AI can set the event up instead, and says what it did", async ({ page }) => {
  // Make a real event, as the agent's MCP calls would, then answer /api/agent with it.
  const made = await (await page.request.post("/api/events", { data: {
    name: "Game night", dates: ["2030-01-08"], start_min: 1080, end_min: 1320, duration_min: 60,
  } })).json() as { id: string };
  await page.route("**/api/agent", (route) => route.fulfill({ json: {
    id: made.id, link: `/e/${made.id}`,
    added: [{ name: "Maya", times: 2 }, { name: "Priya", times: 0 }],
    unclear: [{ person: "Priya", quote: "maybe later in the week?", reason: "No specific time given" }],
    refused: [],
    checker: "flagged",
    flagged: [{ person: "Maya", date: "2030-01-08", reason: "Maya said Thursday, not Tuesday", quote: "Tue after 6" }],
  } }));
  await page.goto("/");
  await page.getByTestId("paste-input").fill("Maya: Tue after 6\nPriya: maybe later in the week?");
  await page.getByTestId("agent-submit").click();
  const result = page.getByTestId("agent-result");
  await expect(result).toContainText("Your event is ready");
  await expect(result).toContainText("Maya: 2 times");
  await expect(result).toContainText("Priya: no times they can make");
  await expect(result).toContainText('Priya: "maybe later in the week?" (No specific time given)');
  await expect(result).toContainText("A second AI questioned these");
  await expect(result).toContainText('Maya, Tue Jan 8: Maya said Thursday, not Tuesday ("Tue after 6")');
  await expect(page.getByTestId("agent-submit")).toHaveText("Or let the AI set the event up for you");
  await page.getByTestId("agent-open").click();
  await expect(page).toHaveURL(new RegExp(`/e/${made.id}$`));
});

test("if the AI can't set it up, the text stays and the error says so", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("paste-input").fill("Maya: Tue after 6");
  await page.getByTestId("agent-submit").click();
  await expect(page.getByTestId("paste-error")).toBeVisible();
  await expect(page.getByTestId("paste-input")).toHaveValue("Maya: Tue after 6");
  await expect(page.getByTestId("agent-result")).toBeHidden();
});
