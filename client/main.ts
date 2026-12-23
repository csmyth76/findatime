import { initConfirm } from "./confirm.ts";
import { initEvent } from "./event.ts";
import { initHome } from "./home.ts";

import { applyTheme, fillThemePicker } from "./theme.ts";

const id = location.pathname.match(/^\/e\/([a-z0-9]+)/)?.[1];
if (id) void initEvent(id);
else {
  // A link like /?theme=dnd opens the site in that theme. The organizer can change it before creating the event.
  applyTheme(new URLSearchParams(location.search).get("theme"));
  for (const sel of document.querySelectorAll<HTMLSelectElement>("select.theme-pick")) {
    fillThemePicker(sel);
    sel.addEventListener("change", () => applyTheme(sel.value));
  }
  initConfirm();
  initHome();
}
