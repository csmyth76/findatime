// How the tests find things on the page. Uses the agreed data-testid hooks, then labels and roles.
import { expect, type Locator, type Page } from "@playwright/test";
import type { EventPayload, ParseResult } from "../../shared/types.ts";

/** Answers /api/parse without a model. Returns the requests it saw. */
export async function mockParse(page: Page, body: unknown, status = 200) {
  const seen: { text: string; today: string }[] = [];
  await page.route("**/api/parse", async (route) => {
    seen.push(route.request().postDataJSON());
    await route.fulfill({ status, json: body });
  });
  return seen;
}

export async function paste(page: Page, text: string) {
  await page.getByTestId("paste-input").fill(text);
  await page.getByTestId("paste-submit").click();
}

export async function toConfirm(page: Page, r: ParseResult, text: string) {
  await mockParse(page, r);
  await page.goto("/");
  await paste(page, text);
  await expect(page.getByTestId("confirm")).toBeVisible();
}

/** person-name may be text or an editable field. */
export const nameOf = (card: Locator) => card.getByTestId("person-name").evaluate((el) =>
  el instanceof HTMLInputElement ? el.value : el.querySelector("input")?.value ?? el.textContent!.trim());

export async function person(page: Page, name: string): Promise<Locator> {
  const cards = page.getByTestId("person");
  for (let i = 0; i < await cards.count(); i++) if (await nameOf(cards.nth(i)) === name) return cards.nth(i);
  throw new Error(`No one called ${name} on the confirm screen`);
}

export const eventId = (page: Page) => new URL(page.url()).pathname.split("/")[2]!;

export async function create(page: Page): Promise<EventPayload> {
  await page.getByTestId("create-event").click();
  await page.waitForURL(/\/e\/[a-z0-9]+/);
  await expect(page.getByTestId("best")).toBeVisible();
  return (await page.request.get(`/api/events/${eventId(page)}`)).json();
}

/** Makes an event straight through the existing API. */
export async function makeEvent(page: Page, event: ParseResult["event"], responses: Record<string, string>) {
  const res = await page.request.post("/api/events", { data: event });
  expect(res.ok()).toBe(true);
  const { id } = await res.json() as { id: string };
  for (const [name, avail] of Object.entries(responses))
    expect((await page.request.put(`/api/events/${id}/responses`, { data: { name, avail } })).ok()).toBe(true);
  return id;
}

export async function noSidewaysScroll(page: Page, where: string) {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll, `${where} scrolls sideways`).toBeLessThanOrEqual(width!);
}

/** Visible controls smaller than 44 x 44. A checkbox or radio counts with its label. */
export async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [role=button], [role=radio]")) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const boxes = [el, ...((el as HTMLInputElement).labels ?? [])].map((x) => x.getBoundingClientRect());
      const own = boxes[0]!;
      if (own.width <= 1 || own.height <= 1) continue;
      const isCheck = el instanceof HTMLInputElement && /checkbox|radio/.test(el.type);
      const big = (isCheck ? boxes : [own]).some((b) => b.width >= 43.5 && b.height >= 43.5);
      if (!big) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || el.id).trim().slice(0, 40)}" ${Math.round(own.width)}x${Math.round(own.height)}`);
    }
    return out;
  });
}

/** Visible text below WCAG AA contrast. Text over images or gradients isn't judged. */
export async function lowContrast(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const rgba = (c: string) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r!, g!, b!, a! / 255] as const;
    };
    const lum = (c: readonly number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const over = (top: readonly number[], under: readonly number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
    const out = new Set<string>();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const text = walk.currentNode.textContent!.trim(), el = walk.currentNode.parentElement!;
      if (!text || ["SCRIPT", "STYLE", "OPTION"].includes(el.tagName) || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const box = el.getBoundingClientRect(); if (box.width <= 1 || box.height <= 1) continue;
      if (el.closest("button:disabled, [aria-disabled=true]")) continue;
      const layers: (readonly number[])[] = []; let image = false;
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const s = getComputedStyle(n); if (s.backgroundImage !== "none") image = true;
        const c = rgba(s.backgroundColor); layers.push(c); if (c[3] === 1) break;
      }
      if (image) continue;
      const page = matchMedia("(prefers-color-scheme: dark)").matches && getComputedStyle(document.documentElement).colorScheme.includes("dark") ? [18, 18, 18] : [255, 255, 255];
      const bg = layers.reverse().reduce<readonly number[]>((u, t) => over(t, u), page);
      const st = getComputedStyle(el), fg = over(rgba(st.color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a) as [number, number];
      const ratio = (hi + 0.05) / (lo + 0.05), size = parseFloat(st.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(st.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio < need - 0.05) out.add(`"${text.slice(0, 40)}" ${ratio.toFixed(2)}, needs ${need}`);
    }
    return [...out];
  });
}
