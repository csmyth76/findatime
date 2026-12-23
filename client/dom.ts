/** Small DOM helpers. Text always goes in as text nodes, so pasted words and names can never become markup. */

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

type Child = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

/** h("button", { class: "x", onclick: fn }, "Label"). Functions become listeners, everything else an attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (typeof value === "function") el.addEventListener(key.replace(/^on/, ""), value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  el.append(...children.filter((c): c is Node | string => c != null && c !== false));
  return el;
}

const ICONS = {
  heart: "M12 20.5S3.5 15.6 3.5 9.4A4.6 4.6 0 0 1 12 6.9a4.6 4.6 0 0 1 8.5 2.5c0 6.2-8.5 11.1-8.5 11.1Z",
  close: "M6.5 6.5l11 11m0-11l-11 11",
  plus: "M12 5v14M5 12h14",
} as const;

let mark: { d: string; fill: string } | null = null;
/** The theme's mark replaces the heart everywhere the heart icon is drawn. */
export function setMark(d: string, fill: string): void { mark = { d, fill }; }

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", name === "heart" && mark ? mark.d : ICONS[name]);
  if (name === "heart" && mark) path.setAttribute("fill-rule", mark.fill);
  svg.append(path);
  return svg;
}

export type Mark = "heart" | "question";

/** The small reaction on a message bubble: a heart when it was understood, a question mark when it needs a look. */
export const tapback = (mark: Mark): HTMLElement =>
  h("span", { class: `tapback ${mark}`, "aria-hidden": "true" }, mark === "heart" ? icon("heart") : "?");

export const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function scrollToEl(el: Element, block: ScrollLogicalPosition = "start"): void {
  el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block });
}
