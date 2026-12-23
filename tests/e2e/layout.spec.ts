import { expect, test, type Page } from "@playwright/test";
import { d1, reply, thread } from "./data.ts";
import { lowContrast, makeEvent, noSidewaysScroll, person, smallTargets, toConfirm } from "./ui.ts";

const longName = "Bartholomew".repeat(5);
const screens: Record<string, (page: Page) => Promise<void>> = {
  home: async (page) => { await page.goto("/"); await expect(page.getByTestId("paste-input")).toBeVisible(); },
  "picking by hand": async (page) => { await page.goto("/"); await page.getByTestId("manual-toggle").click(); await expect(page.locator("#cal")).toBeVisible(); },
  confirm: async (page) => {
    const r = reply();
    r.people[0]!.name = longName;
    r.people[0]!.free[0]!.quote = `${"x".repeat(200)} 6-9pm`;
    await toConfirm(page, r, `${thread}\n${"x".repeat(200)} 6-9pm`);
  },
  event: async (page) => openEvent(page, "Book club", "Maya"),
  "event with very long names": async (page) => openEvent(page, longName, longName),
};
async function openEvent(page: Page, eventName: string, who: string) {
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${d1}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
  const id = await makeEvent(page, { name: eventName, dates: week, start_min: 540, end_min: 1020, duration_min: 60 }, { [who]: "2".repeat(16 * 7), Devon: "02".repeat(8 * 7) });
  await page.goto(`/e/${id}`);
  await expect(page.getByTestId("best")).toBeVisible();
}

for (const [name, open] of Object.entries(screens)) {
  test(`${name}: no sideways scroll`, async ({ page }) => { await open(page); await noSidewaysScroll(page, name); });

  test(`${name}: everything tappable is at least 44 px`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "phones only");
    await open(page);
    expect(await smallTargets(page)).toEqual([]);
  });

  test(`${name}: typing fields are at least 16 px, so phones don't zoom`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "phones only");
    await open(page);
    const small = await page.locator("input:visible, select:visible, textarea:visible").evaluateAll((els) =>
      els.filter((e) => !/checkbox|radio/.test((e as HTMLInputElement).type) && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id || e.outerHTML.slice(0, 60)));
    expect(small).toEqual([]);
  });

  for (const colorScheme of ["light", "dark"] as const) test(`${name}: readable in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page);
    const dark = await page.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
      for (const el of [document.body, document.documentElement]) {
        c.clearRect(0, 0, 1, 1); c.fillStyle = getComputedStyle(el).backgroundColor; c.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
        if (a) return r! + g! + b! < 384;
      }
      return false;
    });
    expect(dark).toBe(colorScheme === "dark");
    expect(await lowContrast(page)).toEqual([]);
  });
}

test("keyboard only, from paste to event", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  const r = reply();
  await page.route("**/api/parse", (route) => route.fulfill({ json: r }));
  await page.goto("/");
  const tabTo = async (id: string) => {
    for (let i = 0; i < 80; i++) {
      if (await page.evaluate((t) => !!document.activeElement?.closest(`[data-testid="${t}"]`), id)) {
        const seen = await page.evaluate(() => { const s = getComputedStyle(document.activeElement!); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== "none"; });
        expect(seen, `focus shows on ${id}`).toBe(true);
        return;
      }
      await page.keyboard.press("Tab");
    }
    throw new Error(`Tab never reached ${id}`);
  };
  await tabTo("paste-input");
  await page.keyboard.insertText(thread);
  await tabTo("paste-submit");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("confirm")).toBeVisible();
  await tabTo("assumed-confirm");
  await page.keyboard.press("Space");
  await tabTo("create-event");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/e\//);
  await expect(page.getByTestId("best")).toContainText("2 of 5");
});

test("the main button never covers the last person", async ({ page }) => {
  await toConfirm(page, reply(), thread);
  const last = await person(page, "Ana");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const a = (await last.boundingBox())!, b = (await page.getByTestId("create-event").boundingBox())!;
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
});
