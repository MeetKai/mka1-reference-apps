import { loadConfig } from "./config";
import type { Deps } from "./handlers";

export function defaultDeps(): Deps {
  return {
    config: loadConfig(process.env),
    // Never follow a redirect: a 307 to plain HTTP would resend tokens or notes in cleartext.
    fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
    now: Date.now,
  };
}
