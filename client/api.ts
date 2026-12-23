import type { AgentResult, ApiError, ErrorCode, EventInput, EventPayload, ParseRequest, ParseResult, ResponseRow } from "../shared/types.ts";

export class RequestError extends Error {
  readonly status: number;
  readonly code: ErrorCode | undefined;
  constructor(message: string, status: number, code?: ErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers: { "content-type": "application/json" },
      body: opts.body === undefined ? null : JSON.stringify(opts.body),
      signal: opts.signal ?? null,
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new RequestError("Can't reach the site. Check your connection and try again.", 0);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as Partial<ApiError>;
    throw new RequestError(e.error || "Something went wrong. Try again.", res.status, e.code);
  }
  if (data === null) throw new RequestError("Something went wrong. Try again.", 500);
  return data as T;
}

const eventPath = (id: string): string => `/api/events/${encodeURIComponent(id)}`;

export const parseThread = (body: ParseRequest, signal: AbortSignal): Promise<ParseResult> =>
  request("/api/parse", { method: "POST", body, signal });

export const runAgent = (body: ParseRequest & { theme?: string }, signal: AbortSignal): Promise<AgentResult> =>
  request("/api/agent", { method: "POST", body, signal });

export const createEvent = (body: EventInput): Promise<{ id: string }> =>
  request("/api/events", { method: "POST", body });

export const getEvent = (id: string): Promise<EventPayload> => request(eventPath(id));

export const saveResponse = (id: string, body: ResponseRow): Promise<{ ok: true }> =>
  request(`${eventPath(id)}/responses`, { method: "PUT", body });
