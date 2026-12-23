// Requests from the Worker to the AWS Lambda are signed with a shared secret, so only the Worker can use it.
// HMAC-SHA256 over "<timestamp>.<body>"; the Lambda refuses a missing, wrong or stale signature.

export const SIGNATURE_HEADER = "x-fat-signature";
export const TIMESTAMP_HEADER = "x-fat-timestamp";
/** How old a signed request may be, so a copied one can't be replayed later. */
export const MAX_AGE_MS = 5 * 60_000;

const hex = (buf: ArrayBuffer): string => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

export async function signHeaders(secret: string, body: string, now = Date.now()): Promise<Record<string, string>> {
  const ts = String(now);
  return { [TIMESTAMP_HEADER]: ts, [SIGNATURE_HEADER]: await hmac(secret, `${ts}.${body}`) };
}

export async function verifySignature(secret: string, body: string, ts: string | undefined, sig: string | undefined, now = Date.now()): Promise<boolean> {
  if (!secret || !ts || !sig || !/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > MAX_AGE_MS) return false;
  const want = await hmac(secret, `${ts}.${body}`);
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
