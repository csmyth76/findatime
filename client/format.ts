export const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function parseDate(s: string): Date {
  const [y = 1970, m = 1, d = 1] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isoDate(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function addDays(dt: Date, n: number): Date {
  const out = new Date(dt);
  out.setDate(out.getDate() + n);
  return out;
}

export function today(): Date {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
}

export const dow = (s: string): string => DOW[parseDate(s).getDay()] ?? "";
export const monthDay = (s: string): string => { const d = parseDate(s); return `${MON[d.getMonth()]} ${d.getDate()}`; };
export const fmtDate = (s: string): string => `${dow(s)} ${monthDay(s)}`;

export function fmtTime(min: number): string {
  if (min === 1440) return "midnight";
  const h = Math.floor(min / 60), m = min % 60;
  const clock = m ? `${h % 12 || 12}:${String(m).padStart(2, "0")}` : `${h % 12 || 12}`;
  return `${clock} ${h < 12 ? "AM" : "PM"}`;
}

/** "5-9 PM", "9 AM-5 PM", "8 PM-midnight" */
export function fmtRange(start: number, end: number): string {
  const a = fmtTime(start), b = fmtTime(end);
  return a.slice(-3) === b.slice(-3) ? `${a.slice(0, -3)}-${b}` : `${a}-${b}`;
}

export function fmtDuration(min: number): string {
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
