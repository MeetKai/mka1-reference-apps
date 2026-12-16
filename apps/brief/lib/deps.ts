import { loadConfig } from "./config";
import type { Deps } from "./handlers";
import type { Fetcher } from "./oauth";

/**
 * The fetch Brief calls MKA1 with. It never follows a redirect: a 307 to plain
 * HTTP would resend tokens or notes in cleartext. It sends a body as bytes,
 * because Next's server fetch re-wraps a Request body as a stream, which goes
 * out chunked, and the gateway refuses a body without Content-Length (411).
 */
export const serverFetch: Fetcher = async (input, init) => {
  const request = new Request(input, init);
  return fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body ? await request.arrayBuffer() : undefined,
    signal: request.signal,
    redirect: "error",
  });
};

export function defaultDeps(): Deps {
  return { config: loadConfig(process.env), fetch: serverFetch, now: Date.now };
}
