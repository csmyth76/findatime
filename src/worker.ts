// API for Better when2meet. Static files in /public are served by Cloudflare;
// requests that don't match a file come here.
import { handle } from "./app.ts";
import type { Env } from "./app.ts";
import { modelFromEnv } from "./model.ts";

export default {
  fetch: (request, env) => handle(request, env, modelFromEnv),
} satisfies ExportedHandler<Env>;
