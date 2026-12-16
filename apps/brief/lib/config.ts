import { z } from "zod";

const Value = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.includes("<"), "Replace the placeholder");
const Origin = z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, ""));

const Env = z.object({
  APP_URL: Origin,
  MKA1_API_URL: Origin,
  MKA1_ISSUER: Origin.optional(),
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

export function loadConfig(env: NodeJS.ProcessEnv): Config {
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
