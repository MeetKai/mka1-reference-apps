import { loadConfig } from "./config";
import type { Deps } from "./handlers";

export function defaultDeps(): Deps {
  return {
    config: loadConfig(process.env),
    fetch: (input, init) => fetch(input, init),
    now: Date.now,
  };
}
