// Daily limits on pastes, so a visitor or a script can't run up the model bill.
import { TOTAL_DAILY_LIMIT, VISITOR_DAILY_LIMIT } from "../shared/types.ts";

/** The row that counts everyone. A hashed visitor is hex, so it can't collide. */
const EVERYONE = "*";

/** IPv6 visitors get a whole /64, so count that rather than each address in it. */
export function networkOf(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(gap).fill("0"), ...right].slice(0, 4).map((p) => p.replace(/^0+(?=.)/, "")).join(":");
}

export async function hashVisitor(ip: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(networkOf(ip)));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Counts one paste, or says which limit stopped it. One SQL statement adds to both counts or to neither. */
export async function countPaste(db: D1Database, visitor: string, day: string): Promise<"ok" | "limit_visitor" | "limit_total"> {
  const { results } = await db.prepare(
    `INSERT INTO usage (day, visitor, count)
     SELECT ?1, who.visitor, 1 FROM (SELECT ?2 AS visitor UNION ALL SELECT '${EVERYONE}') AS who
     WHERE COALESCE((SELECT count FROM usage WHERE day = ?1 AND visitor = ?2), 0) < ?3
       AND COALESCE((SELECT count FROM usage WHERE day = ?1 AND visitor = '${EVERYONE}'), 0) < ?4
     ON CONFLICT (day, visitor) DO UPDATE SET count = count + 1
     RETURNING visitor`,
  ).bind(day, visitor, VISITOR_DAILY_LIMIT, TOTAL_DAILY_LIMIT).all();
  if (results.length === 2) return "ok";
  if (results.length !== 0) throw new Error("usage count incomplete");
  const mine = await db.prepare("SELECT count FROM usage WHERE day = ? AND visitor = ?").bind(day, visitor).first<number>("count");
  return (mine ?? 0) >= VISITOR_DAILY_LIMIT ? "limit_visitor" : "limit_total";
}
