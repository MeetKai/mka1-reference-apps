import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { SDK } from "@meetkai/mka1";
import type { Config } from "./config";
import { MAX_TEXT_LENGTH, MIN_TEXT_LENGTH, SESSION_HEADER } from "./contract";
import {
  ApiFailure,
  createClient,
  getIdentity,
  listModels,
  summarize as summarizeText,
  toApiFailure,
  type FailureReason,
} from "./mka1";
import type { Notice } from "./notices";
import {
  OAuthRefused,
  authorizeUrl,
  discover,
  exchangeCode,
  newLogin,
  readCallback,
  refreshTokens,
  revoke,
  type CallbackOutcome,
  type Fetcher,
} from "./oauth";
import {
  LOGIN_COOKIE,
  PendingLogin,
  SESSION_COOKIE,
  Session,
  clearCookie,
  readCookie,
  writeCookie,
} from "./session";

export type Deps = { config: Config; fetch: Fetcher; now: () => number };

const LOGIN_SECONDS = 10 * 60;
// Refresh a little early so a token does not expire between Brief and the gateway.
const REFRESH_MARGIN_MS = 30_000;

const STATUS = {
  expired: 401,
  unavailable: 401,
  stale: 409,
  forbidden: 403,
  rate_limited: 429,
  rejected: 422,
  refused: 422,
  invalid_input: 400,
  invalid_output: 502,
  upstream: 502,
} satisfies Record<FailureReason, number>;

function home(deps: Deps, notice?: Notice) {
  const url = new URL("/", deps.config.appUrl);
  if (notice) url.searchParams.set("notice", notice);
  return NextResponse.redirect(url, 303);
}

function failure(reason: FailureReason, message: string) {
  return NextResponse.json({ error: { reason, message } }, { status: STATUS[reason] });
}

/** Browsers send Origin on POST; refuse any that is not Brief's own. */
function crossSite(request: NextRequest, config: Config) {
  const origin = request.headers.get("origin");
  return (
    (origin !== null && origin !== new URL(config.appUrl).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  );
}

export async function login(request: NextRequest, deps: Deps) {
  if (crossSite(request, deps.config))
    return failure("forbidden", "Cross-site requests are not allowed.");
  const pending = newLogin();
  let target: string;
  try {
    target = authorizeUrl(await discover(deps.config, deps.fetch), deps.config, pending);
  } catch {
    return home(deps, "upstream");
  }
  const response = NextResponse.redirect(target, 303);
  writeCookie(response, request.cookies, LOGIN_COOKIE, pending, deps.config, LOGIN_SECONDS);
  return response;
}

export async function callback(request: NextRequest, deps: Deps) {
  const pending = readCookie(request.cookies, LOGIN_COOKIE, PendingLogin, deps.config);
  const outcome = readCallback(request.nextUrl.searchParams, pending, deps.config.issuer);
  const response = await finishLogin(outcome, request, deps);
  clearCookie(response, request.cookies, LOGIN_COOKIE, deps.config);
  return response;
}

// Errors the authorization server sends back when it will not deal with this client at all.
const CLIENT_ERRORS = new Set(["invalid_client", "unauthorized_client"]);

async function finishLogin(outcome: CallbackOutcome, request: NextRequest, deps: Deps) {
  switch (outcome.kind) {
    case "invalid":
      return home(deps, "login_failed");
    case "denied":
      return home(deps, "denied");
    case "refused":
      return home(deps, CLIENT_ERRORS.has(outcome.error) ? "client_rejected" : "login_failed");
    case "code":
      break;
  }
  const { config } = deps;
  try {
    const tokens = await exchangeCode(config, deps.fetch, outcome.code, outcome.verifier);
    const identity = await getIdentity(
      createClient(config.apiUrl, tokens.access_token, deps.fetch),
    );
    const session: Session = {
      id: randomBytes(16).toString("base64url"),
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      expiresAt: deps.now() + tokens.expires_in * 1000,
      ...identity,
    };
    const response = home(deps);
    writeCookie(
      response,
      request.cookies,
      SESSION_COOKIE,
      session,
      config,
      tokens.refresh_expires_in ?? tokens.expires_in,
    );
    return response;
  } catch (cause) {
    if (cause instanceof OAuthRefused) {
      return home(deps, CLIENT_ERRORS.has(cause.error) ? "client_rejected" : "login_failed");
    }
    const failed = toApiFailure(cause);
    console.warn("Sign-in failed:", failed.reason);
    return home(
      deps,
      failed.reason === "unavailable" || failed.reason === "upstream"
        ? failed.reason
        : "login_failed",
    );
  }
}

export async function logout(request: NextRequest, deps: Deps) {
  if (crossSite(request, deps.config))
    return failure("forbidden", "Cross-site requests are not allowed.");
  const session = readCookie(request.cookies, SESSION_COOKIE, Session, deps.config);
  const form = await request.formData().catch(() => null);
  // A tab left from an earlier sign-in must not sign out the account that replaced it.
  if (session && form?.get("session") !== session.id) return home(deps);
  if (session?.refreshToken) {
    await revoke(deps.config, deps.fetch, session.refreshToken).catch(() => {
      console.warn("Refresh token revocation failed");
    });
  }
  const response = home(deps, "signed_out");
  clearCookie(response, request.cookies, SESSION_COOKIE, deps.config);
  return response;
}

/**
 * Runs `work` with a current access token, refreshing first if it is about
 * to expire. A rotated refresh token is saved even when `work` fails,
 * because the old one is already spent.
 */
async function withSession<T>(request: NextRequest, deps: Deps, work: (sdk: SDK) => Promise<T>) {
  const { config } = deps;
  if (crossSite(request, config))
    return failure("forbidden", "Cross-site requests are not allowed.");
  const stored = readCookie(request.cookies, SESSION_COOKIE, Session, config);
  if (!stored) return failure("expired", "Sign in to continue.");
  // A tab opened before someone signed in again would otherwise act as the new account.
  if (request.headers.get(SESSION_HEADER) !== stored.id) {
    return failure("stale", "You signed in again in another tab. Reload this page.");
  }
  let session = stored;
  let rotated: { session: Session; maxAge: number } | null = null;
  let response: NextResponse;
  try {
    if (session.expiresAt - REFRESH_MARGIN_MS <= deps.now()) {
      if (!session.refreshToken)
        throw new ApiFailure("expired", "Your session ended. Sign in again.");
      // A refresh that failed or may have reached the server leaves no usable
      // refresh token, so the person signs in again rather than retrying it.
      const tokens = await refreshTokens(config, deps.fetch, session.refreshToken).catch(() => {
        throw new ApiFailure("expired", "Your session ended. Sign in again.");
      });
      session = {
        ...session,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? session.refreshToken,
        expiresAt: deps.now() + tokens.expires_in * 1000,
      };
      rotated = { session, maxAge: tokens.refresh_expires_in ?? tokens.expires_in };
    }
    response = NextResponse.json(
      await work(createClient(config.apiUrl, session.accessToken, deps.fetch)),
    );
  } catch (cause) {
    const failed = toApiFailure(cause);
    console.warn(`MKA1 request failed: ${failed.reason}`, failed.detail ?? "");
    response = failure(failed.reason, failed.message);
    if (failed.reason === "expired" || failed.reason === "unavailable") {
      clearCookie(response, request.cookies, SESSION_COOKIE, config);
      return response;
    }
  }
  if (rotated) {
    writeCookie(response, request.cookies, SESSION_COOKIE, rotated.session, config, rotated.maxAge);
  }
  return response;
}

export function models(request: NextRequest, deps: Deps) {
  return withSession(request, deps, async (sdk) => ({ models: await listModels(sdk) }));
}

const SummarizeInput = z.object({
  model: z.string().trim().min(1).max(200),
  text: z
    .string()
    .trim()
    .min(MIN_TEXT_LENGTH, `Paste at least ${MIN_TEXT_LENGTH} characters.`)
    .max(MAX_TEXT_LENGTH, `Paste at most ${MAX_TEXT_LENGTH.toLocaleString("en-US")} characters.`),
});

export async function summarize(request: NextRequest, deps: Deps) {
  if (crossSite(request, deps.config))
    return failure("forbidden", "Cross-site requests are not allowed.");
  const input = SummarizeInput.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return failure(
      "invalid_input",
      input.error.issues[0]?.message ?? "Choose a model and paste some text.",
    );
  }
  return withSession(request, deps, async (sdk) => ({
    brief: await summarizeText(sdk, input.data.model, input.data.text),
  }));
}
