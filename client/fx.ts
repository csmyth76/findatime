/* Tap effects: hearts float up when a time is marked, the box shatters when it's cleared.
   Kept smooth by animating only transform and opacity, capping bursts per drag and
   pieces on screen, and removing each piece when its animation ends. */
import { icon, reducedMotion } from "./dom.ts";

const MAX_LIVE = 30;
const MAX_PER_STROKE = 4;
const HEARTS = 3;
const SHARDS = 8;

let live = 0;
let thisStroke = 0;
let layer: HTMLElement | null = null;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

export function startStroke(): void { thisStroke = 0; }

export function burst(el: Element, marked: boolean): void {
  if (thisStroke >= MAX_PER_STROKE || reducedMotion()) return;
  thisStroke++;
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "fx-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.append(layer);
  }
  const r = el.getBoundingClientRect();
  if (marked) hearts(layer, r); else shatter(layer, r);
}

function hearts(into: HTMLElement, r: DOMRect): void {
  for (let n = 0; n < HEARTS && live < MAX_LIVE; n++) {
    const p = document.createElement("span");
    p.className = "fx heart";
    p.append(icon("heart")); // the theme's mark: a heart in Classic
    p.style.left = `${r.left + r.width / 2}px`;
    p.style.top = `${r.top + r.height / 2}px`;
    into.append(p);
    live++;
    const dx = rnd(-18, 18), spin = rnd(-15, 15);
    const anim = p.animate([
      { transform: "translate(-50%,-50%) scale(.6)", opacity: 0 },
      { transform: `translate(calc(-50% + ${dx * 0.4}px), calc(-50% - 14px)) scale(1)`, opacity: 1, offset: 0.25 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% - 56px)) rotate(${spin}deg) scale(.9)`, opacity: 0 },
    ], { duration: rnd(900, 1200), easing: "cubic-bezier(.2,.7,.3,1)", delay: n * 40, fill: "backwards" });
    anim.onfinish = anim.oncancel = () => { p.remove(); live--; };
  }
}

// Clearing a time: the box itself cracks into triangle shards that fly apart and fall.
function shatter(into: HTMLElement, r: DOMRect): void {
  if (live + SHARDS > MAX_LIVE) return;
  const box = document.createElement("div");
  box.className = "fx-box";
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  into.append(box);
  live += SHARDS;
  const cx = rnd(35, 65), cy = rnd(35, 65);
  const pts: [number, number][] = [[0, 0], [33, 0], [66, 0], [100, 0], [100, 100], [66, 100], [33, 100], [0, 100]];
  const anims = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length] ?? a;
    const p = document.createElement("div");
    p.className = "fx-shard";
    p.style.clipPath = `polygon(${a[0]}% ${a[1]}%, ${b[0]}% ${b[1]}%, ${cx}% ${cy}%)`;
    p.style.transformOrigin = `${(a[0] + b[0] + cx) / 3}% ${(a[1] + b[1] + cy) / 3}%`;
    box.append(p);
    const mx = ((a[0] + b[0]) / 2 - cx) / 100, my = ((a[1] + b[1]) / 2 - cy) / 100;
    const dx = mx * r.width * rnd(0.6, 1.2), spin = rnd(-160, 160);
    return p.animate([
      { transform: "translate(0,0) rotate(0deg)", opacity: 1 },
      { transform: `translate(${dx * 0.4}px, ${my * r.height * 0.6}px) rotate(${spin * 0.2}deg)`, opacity: 1, offset: 0.15 },
      { transform: `translate(${dx}px, ${r.height * rnd(2, 3)}px) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: rnd(600, 800), easing: "cubic-bezier(.4,0,.9,.6)" });
  });
  Promise.all(anims.map((a) => a.finished)).catch(() => {}).finally(() => { box.remove(); live -= SHARDS; });
}
