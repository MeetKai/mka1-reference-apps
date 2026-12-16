import { z } from "zod";

const Value = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.includes("<"), "Replace the placeholder");
// Parsed URLs, so scheme and host are lowercase and comparisons with discovery hold.
const Https = z
  .url({ protocol: /^https$/ })
  .transform((url) => new URL(url).href.replace(/\/+$/, ""));
// Brief itself may run on plain HTTP only on this machine, for local development.
const AppOrigin = z
  .url({ protocol: /^https?$/ })
  .transform((url) => new URL(url))
  .refine(
    (url) =>
      url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname),
    "Use HTTPS, or HTTP on localhost",
  )
  .transform((url) => url.origin);

const Env = z.object({
  APP_URL: AppOrigin,
  MKA1_API_URL: Https,
  MKA1_ISSUER: Https.optional(),
  MKA1_CLIENT_ID: Value,
  MKA1_CLIENT_SECRET: Value,
  SESSION_SECRET: Value.pipe(z.string().min(32, "Use at least 32 characters")),
});

export type Config = {
  appUrl: string;
  apiUrl: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  redirectUri: string;
  secureCookies: boolean;
};

/** Missing or invalid settings, named so the deployer can fix them. */
export class ConfigError extends Error {}

/** Environment variables, as `process.env` provides them. */
export type Environment = Readonly<Record<string, string | undefined>>;

export function loadConfig(env: Environment): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new ConfigError(`Set ${names.join(", ")} in the environment, then restart Brief.`);
  }
  const settings = parsed.data;
  return {
    appUrl: settings.APP_URL,
    apiUrl: settings.MKA1_API_URL,
    // mk-authentication's issuer is the gateway plus this path.
    issuer: settings.MKA1_ISSUER ?? `${settings.MKA1_API_URL}/api/v1/authentication`,
    clientId: settings.MKA1_CLIENT_ID,
    clientSecret: settings.MKA1_CLIENT_SECRET,
    sessionSecret: settings.SESSION_SECRET,
    redirectUri: `${settings.APP_URL}/api/auth/callback`,
    secureCookies: settings.APP_URL.startsWith("https://"),
  };
}
