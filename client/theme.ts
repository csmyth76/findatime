/** Puts a theme on the page: its colors, heading font and mark. Themes are defined in shared/themes.ts. */
import { THEMES, themeById } from "../shared/themes.ts";
import type { Theme, ThemeColors } from "../shared/themes.ts";
import { setMark } from "./dom.ts";

let current: Theme = themeById(undefined);

export const currentTheme = (): Theme => current;

const vars = (c: Partial<ThemeColors>): string =>
  Object.entries(c).map(([k, v]) => `--${k}: ${v};`).join(" ");

/** Fills a theme picker with every theme. */
export function fillThemePicker(sel: HTMLSelectElement): void {
  sel.replaceChildren(...THEMES.map((t) => new Option(t.name, t.id)));
  sel.value = current.id;
}

export function applyTheme(id: unknown): void {
  const t = themeById(id);
  current = t;
  setMark(t.mark, t.markFill ?? "nonzero");
  const root = document.documentElement;
  root.dataset.theme = t.id;

  let style = document.getElementById("theme-vars");
  if (!style) {
    style = document.createElement("style");
    style.id = "theme-vars";
    document.head.append(style);
  }
  const display = t.display ? ` --display: ${t.display};` : "";
  style.textContent = `:root { ${vars(t.light)}${display} }\n@media (prefers-color-scheme: dark) { :root { ${vars(t.dark)} } }`;

  // The mark: every one already on the page, and the tab icon.
  for (const path of document.querySelectorAll<SVGPathElement>("svg.icon-heart path")) {
    path.setAttribute("d", t.mark);
    path.setAttribute("fill-rule", t.markFill ?? "nonzero");
  }
  const color = t.light.heart ?? "#d81e5b";
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) {
    icon.href = `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" fill-rule="${t.markFill ?? "nonzero"}" d="${t.mark}"/></svg>`)}`;
  }
  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][media*="light"]');
  if (bar) bar.content = t.light.bg ?? "#fdf0f3";
  const barDark = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][media*="dark"]');
  if (barDark) barDark.content = t.dark.bg ?? "#12151d";

  for (const sel of document.querySelectorAll<HTMLSelectElement>("select.theme-pick")) sel.value = t.id;
}
