import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Config } from "./config";
import type { PendingLogin } from "./session";

/** Every app an organization registers gets exactly these API scopes. */
export const SCOPES = "openid profile email offline_access read:responses write:responses";

export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const HttpsUrl = z.url({ protocol: /^https$/ });
const Discovery = z.object({
  issuer: z.string(),
  authorization_endpoint: HttpsUrl,
  token_endpoint: HttpsUrl,
  revocation_endpoint: HttpsUrl,
});
export type Discovery = z.infer<typeof Discovery>;

const Tokens = z.object({
  access_token: z.string().min(1),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  refresh_expires_in: z.number().int().positive().optional(),
});
export type Tokens = z.infer<typeof Tokens>;

const TokenError = z.object({ error: z.string() });

/** The authorization server answered and said no. */
export class OAuthRefused extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
  ) {
    super(`Token endpoint refused the request: ${status} ${error}`);
  }
}

// One deadline covers discovery and the token request, so a refresh plus the
// SDK's model timeout stays inside the 60 s route limit.
const TIMEOUT_MS = 10_000;
const discovered = new Map<string, Discovery>();

export async function discover(
  config: Config,
  fetcher: Fetcher,
  signal = AbortSignal.timeout(TIMEOUT_MS),
): Promise<Discovery> {
  const known = discovered.get(config.issuer);
  if (known) return known;
  const response = await fetcher(`${config.issuer}/.well-known/openid-configuration`, { signal });
  if (!response.ok) throw new Error(`Discovery failed with ${response.status}`);
  const document = Discovery.parse(await response.json());
  if (document.issuer !== config.issuer)
    throw new Error("Discovery issuer does not match MKA1_ISSUER");
  discovered.set(config.issuer, document);
  return document;
}

export function newLogin(): PendingLogin {
  return {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(32).toString("base64url"),
  };
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function authorizeUrl(discovery: Discovery, config: Config, login: PendingLogin): string {
  const url = new URL(discovery.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: SCOPES,
    state: login.state,
    code_challenge: codeChallenge(login.verifier),
    code_challenge_method: "S256",
    resource: config.issuer,
  }).toString();
  return url.toString();
}

export type CallbackOutcome =
  | { kind: "code"; code: string; verifier: string }
  | { kind: "denied" }
  | { kind: "refused"; error: string }
  | { kind: "invalid" };

/** Checks state and issuer (RFC 9207) before trusting anything else in the redirect. */
export function readCallback(
  params: URLSearchParams,
  login: PendingLogin | null,
  issuer: string,
): CallbackOutcome {
  if (!login || params.get("state") !== login.state || params.get("iss") !== issuer) {
    return { kind: "invalid" };
  }
  const error = params.get("error");
  if (error === "access_denied") return { kind: "denied" };
  if (error) return { kind: "refused", error };
  const code = params.get("code");
  return code ? { kind: "code", code, verifier: login.verifier } : { kind: "invalid" };
}

function basicAuth(config: Config) {
  const pair = `${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`;
  return `Basic ${Buffer.from(pair).toString("base64")}`;
}

async function post(
  url: string,
  config: Config,
  fetcher: Fetcher,
  form: Record<string, string>,
  signal: AbortSignal,
) {
  return fetcher(url, {
    method: "POST",
    headers: {
      Authorization: basicAuth(config),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(form),
    cache: "no-store",
    signal,
  });
}

async function requestTokens(
  config: Config,
  fetcher: Fetcher,
  form: Record<string, string>,
): Promise<Tokens> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const { token_endpoint } = await discover(config, fetcher, signal);
  const response = await post(
    token_endpoint,
    config,
    fetcher,
    { ...form, resource: config.issuer },
    signal,
  );
  const body = await response.json().catch(() => null);
  if (response.status >= 400 && response.status < 500) {
    throw new OAuthRefused(
      response.status,
      TokenError.safeParse(body).data?.error ?? "unknown_error",
    );
  }
  if (!response.ok) throw new Error(`Token endpoint failed with ${response.status}`);
  return Tokens.parse(body);
}

export function exchangeCode(config: Config, fetcher: Fetcher, code: string, verifier: string) {
  return requestTokens(config, fetcher, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
}

/** Refresh tokens rotate and are single-use: persist the replacement before using the new access token. */
export function refreshTokens(config: Config, fetcher: Fetcher, refreshToken: string) {
  return requestTokens(config, fetcher, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

/** Stops renewal. An access token already issued stays valid until it expires. */
export async function revoke(config: Config, fetcher: Fetcher, refreshToken: string) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const { revocation_endpoint } = await discover(config, fetcher, signal);
  const response = await post(
    revocation_endpoint,
    config,
    fetcher,
    { token: refreshToken, token_type_hint: "refresh_token" },
    signal,
  );
  if (!response.ok) throw new Error(`Revocation failed with ${response.status}`);
}
