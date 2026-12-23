import type { ApiError, ErrorCode } from "../shared/types.ts";
import { createEvent, getEvent, saveResponse } from "./events.ts";
import type { Result } from "./events.ts";
import { runAgentRoute } from "./agent.ts";
import { handleMcp } from "./mcp.ts";
import type { ModelEnv, ThreadModel } from "./model.ts";
import { parseThread } from "./parse.ts";

export interface Env extends ModelEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  IP_SALT?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const errorJson = (status: number, error: string, code?: ErrorCode) => json({ error, code } satisfies ApiError, status);

const reply = <T>(r: Result<T>, body: (value: T) => unknown = (v) => v) =>
  r.ok ? json(body(r.value)) : errorJson(r.status, r.error, r.status === 404 ? "not_found" : "bad_request");

async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `getModel` is passed in so tests can use a fake one. */
export async function handle(request: Request, env: Env, getModel: (env: ModelEnv) => ThreadModel | null): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);

  if (parts[0] === "api" && parts[1] === "events") {
    const id = parts[2] ?? "";
    if (parts.length === 2 && request.method === "POST") {
      const body = await readObject(request);
      return body ? reply(await createEvent(env.DB, body)) : errorJson(400, "Invalid JSON", "bad_request");
    }
    if (parts.length === 3 && request.method === "GET") return reply(await getEvent(env.DB, id));
    if (parts.length === 4 && parts[3] === "responses" && request.method === "PUT") {
      const body = await readObject(request);
      return body
        ? reply(await saveResponse(env.DB, id, body.name, () => String(body.avail || ""), body.checked !== false), () => ({ ok: true }))
        : errorJson(400, "Invalid JSON", "bad_request");
    }
    return errorJson(404, "Not found", "not_found");
  }

  if (parts.length === 2 && parts[0] === "api" && parts[1] === "parse") {
    if (request.method !== "POST") return errorJson(405, "Use POST", "bad_request");
    const out = await parseThread(request, env, getModel(env));
    return out.ok ? json(out.value) : errorJson(out.status, out.error, out.code);
  }

  if (parts.length === 2 && parts[0] === "api" && parts[1] === "agent") {
    if (request.method !== "POST") return errorJson(405, "Use POST", "bad_request");
    const out = await runAgentRoute(request, env);
    return out.ok ? json(out.value) : errorJson(out.status, out.error, out.code);
  }

  if (parts.length === 1 && parts[0] === "mcp") return handleMcp(request, env.DB);

  // Event pages live at /e/<id>; serve the single page for them.
  if (parts[0] === "e") {
    return env.ASSETS.fetch(new Request(new URL("/", url), request));
  }

  return env.ASSETS.fetch(request);
}
