// Themes: how an event looks. A theme changes only the look, never the words, because it can't know what the group is
// doing (a show or a practice, on the ice or off). The organizer picks one, it's saved with the event, and everyone who opens the link sees it.
// To add a theme, add one entry to THEMES. Nothing else needs to change. See THEMES.md.

/** Colors a theme can set. Each one is a CSS variable in public/style.css (--bg, --surface, ...). */
export interface ThemeColors {
  bg: string;          // page background
  surface: string;     // cards and the grid
  text: string;        // main text: 4.5:1 or better on bg and surface
  muted: string;       // secondary text: 4.5:1 or better on bg
  line: string;        // dividers
  field: string;       // borders of boxes and buttons
  bubble: string;      // message bubbles
  accent: string;      // buttons and links
  "accent-text": string; // text on buttons: 4.5:1 or better on accent
  free: string;        // a time someone can make, as a chip
  "free-text": string; // text on free
  heart: string;       // the theme's mark: "can make it"
  "heart-off": string; // the mark when someone can't
  s0: string;          // grid box: not marked
  s2: string;          // grid box: available
  "shade-rgb": string; // "r, g, b" used to shade the grid by how many are free
}

export interface Theme {
  id: string;
  /** Shown in the theme picker. */
  name: string;
  /** The mark that stands for "can make it": an SVG path in a 24 x 24 box, filled. Classic uses a heart. */
  mark: string;
  /** "evenodd" cuts holes where shapes overlap, as in the D&D die. */
  markFill?: "nonzero" | "evenodd";
  /** Heading font stack. Fonts installed on phones and computers only, so nothing extra is downloaded. */
  display?: string;
  /** Missing colors fall back to Classic's. */
  light: Partial<ThemeColors>;
  dark: Partial<ThemeColors>;
}

const HEART = "M12 20.5S3.5 15.6 3.5 9.4A4.6 4.6 0 0 1 12 6.9a4.6 4.6 0 0 1 8.5 2.5c0 6.2-8.5 11.1-8.5 11.1Z";

export const THEMES: Theme[] = [
  {
    id: "classic",
    name: "Classic",
    mark: HEART,
    light: {},
    dark: {},
  },
  {
    // Plain: white and greys, a slate button, the usual system font, and a check mark. Nothing decorative.
    id: "neutral",
    name: "Neutral",
    mark: "M12 2.5a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0-19zM10.4 14.3l-3-3-1.6 1.6 4.6 4.6 7.8-7.8-1.6-1.6z",
    markFill: "evenodd",
    display: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    light: {
      bg: "#f6f7f8", surface: "#ffffff", text: "#1b1e22", muted: "#565d66", line: "#e2e5e9", field: "#8a919a",
      bubble: "#eef0f2", accent: "#2f3a48", "accent-text": "#ffffff", free: "#e4e9ef", "free-text": "#22303f",
      heart: "#2f6e4f", "heart-off": "#d9dde2", s0: "#eceef1", s2: "#2f3a48", "shade-rgb": "30, 35, 42",
    },
    dark: {
      bg: "#121417", surface: "#1c1f24", text: "#eceef1", muted: "#a7aeb7", line: "#2e333a", field: "#6b737d",
      bubble: "#272b31", accent: "#c9d3df", "accent-text": "#14181d", free: "#2a3440", "free-text": "#dde6f0",
      heart: "#6fcf9c", "heart-off": "#3a4049", s0: "#22262b", s2: "#9fb0c4", "shade-rgb": "255, 255, 255",
    },
  },
  {
    // Theater colors: curtain red, a warm house-lights cream, and a spotlight-gold star.
    id: "improv",
    name: "Improv",
    mark: "M12 2.8l2.75 5.9 6.45.75-4.8 4.4 1.3 6.4L12 17.05 6.3 20.25l1.3-6.4-4.8-4.4 6.45-.75z",
    display: '"Rockwell", "Rockwell Nova", "Roboto Slab", "Georgia", serif',
    light: {
      bg: "#fff5e9", surface: "#ffffff", text: "#2a1215", muted: "#6b4b4f", line: "#f0dccb", field: "#9a7c7f",
      bubble: "#f7ebe3", accent: "#a8102b", "accent-text": "#ffffff", free: "#fde1e4", "free-text": "#7d0d20",
      heart: "#b97400", "heart-off": "#ecdcd0", s0: "#f4e9e1", s2: "#a8102b", "shade-rgb": "70, 20, 28",
    },
    dark: {
      bg: "#160b10", surface: "#24141a", text: "#fbeee6", muted: "#c9adb0", line: "#3d2830", field: "#8c6e74",
      bubble: "#33202a", accent: "#ff8090", "accent-text": "#2a0710", free: "#4a1622", "free-text": "#ffd9de",
      heart: "#ffc23d", "heart-off": "#4a3540", s0: "#2a1a21", s2: "#ff5c70", "shade-rgb": "255, 255, 255",
    },
  },
  {
    // Tabletop colors: parchment, oxblood and old gold, a serif like an old rulebook, and a d20 for the mark.
    id: "dnd",
    name: "D&D",
    mark: "M12 2.3l8.4 4.85v9.7L12 21.7l-8.4-4.85v-9.7zM12 7.2l4.6 8H7.4z",
    markFill: "evenodd",
    display: '"Palatino Linotype", "Book Antiqua", Palatino, "URW Palladio L", Georgia, serif',
    light: {
      bg: "#f3e9d2", surface: "#fbf6ea", text: "#2b1d10", muted: "#62503c", line: "#e0d0ae", field: "#8f7a5c",
      bubble: "#ece0c6", accent: "#7a1d1d", "accent-text": "#fff6e6", free: "#f3dcd2", "free-text": "#5e1515",
      heart: "#6b3fa0", "heart-off": "#dccdb0", s0: "#ece2cb", s2: "#7a1d1d", "shade-rgb": "60, 40, 15",
    },
    dark: {
      bg: "#15110d", surface: "#221b14", text: "#f1e6d0", muted: "#bfae92", line: "#3a3024", field: "#85735a",
      bubble: "#2e251b", accent: "#e0b24a", "accent-text": "#2a1d05", free: "#3a2a12", "free-text": "#f6deb0",
      heart: "#b993ff", "heart-off": "#43382b", s0: "#261f17", s2: "#c9962e", "shade-rgb": "255, 255, 255",
    },
  },
  {
    // Rink colors: ice white and cold blues, a light, open font, and a snowflake for the mark.
    id: "skating",
    name: "Ice skating",
    mark: "M10.70 2.50 13.30 2.50 13.30 21.50 10.70 21.50ZM19.58 6.12 20.88 8.38 4.42 17.88 3.12 15.62ZM3.12 8.38 4.42 6.12 20.88 15.62 19.58 17.88Z",
    display: '"Avenir Next", "Avenir", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
    light: {
      bg: "#eef6fb", surface: "#ffffff", text: "#0e2433", muted: "#47606f", line: "#d5e6f0", field: "#7f97a6",
      bubble: "#e4eff6", accent: "#0b5f8f", "accent-text": "#ffffff", free: "#d6ecfa", "free-text": "#0a4469",
      heart: "#1a7fb3", "heart-off": "#d3e1ea", s0: "#e7eff4", s2: "#0b5f8f", "shade-rgb": "14, 36, 51",
    },
    dark: {
      bg: "#0b1620", surface: "#13222f", text: "#e8f3fa", muted: "#9fb6c6", line: "#24384a", field: "#63808f",
      bubble: "#1c3040", accent: "#7cc8f2", "accent-text": "#04202f", free: "#143b56", "free-text": "#d6efff",
      heart: "#a8e1ff", "heart-off": "#2c4152", s0: "#172838", s2: "#4fb0e6", "shade-rgb": "255, 255, 255",
    },
  },
];

export const DEFAULT_THEME = "classic";

export const themeById = (id: unknown): Theme =>
  THEMES.find((t) => t.id === id) ?? (THEMES[0] as Theme);

/** A saved theme id, or Classic for anything unknown, including themes removed later. */
export const cleanThemeId = (id: unknown): string => themeById(id).id;
