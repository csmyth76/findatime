import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { handle } from "../../src/app.ts";
import type { Env } from "../../src/app.ts";
import type { Reading, ThreadModel } from "../../src/model.ts";

/** A real local D1 database in memory, with the real schema. */
export async function startDb() {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, envFiles: [] });
  const sql = readFileSync("schema.sql", "utf8").replace(/--.*$/gm, "");
  for (const s of sql.split(";").filter((x) => x.trim())) await proxy.env.DB.prepare(s).run();
  return { db: proxy.env.DB, stop: () => proxy.dispose() };
}

export class FakeModel implements ThreadModel {
  calls: { text: string; today: string }[] = [];
  constructor(public answer: Reading | Error = reading()) {}
  async read(text: string, today: string) {
    this.calls.push({ text, today });
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
}

export const reading = (r: Partial<Reading> = {}): Reading =>
  ({ event_name: "Dinner", duration_min: null, duration_quote: null, candidate_dates: [], people: [], ...r });

type Person = Reading["people"][number];
export const person = (name: string, p: Partial<Person> = {}): Person => ({ name, free: [], busy: [], unclear: [], ...p });
export const win = (date: string, start: string, end: string, quote: string) => ({ date, start, end, quote });

export function app(db: D1Database, model: ThreadModel | null = null, env: Partial<Env> = { IP_SALT: "salt" }) {
  const assets = { fetch: async (r: Request) => new Response(`asset ${new URL(r.url).pathname}`) };
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    handle(new Request(`https://w2m.test${path}`, {
      method, headers: { "content-type": "application/json", ...headers },
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }), { DB: db, ASSETS: assets, ...env } as unknown as Env, () => model);
}
