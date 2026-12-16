import { describe, expect, test } from "bun:test";
import { NextResponse } from "next/server";
import { callback, login, logout, models, summarize, type Deps } from "@/lib/handlers";
import type { Fetcher } from "@/lib/oauth";
import { LOGIN_COOKIE, SESSION_COOKIE, Session, readCookie, writeCookie } from "@/lib/session";
import {
  API,
  ISSUER,
  config,
  cookieHeader,
  discovery,
  fakeFetch,
  identity,
  json,
  model,
  oauthRoutes,
  appRequest,
  responseBody,
  tokens,
} from "./fixtures";

const NOW = 1_800_000_000_000;
const MODELS = `GET ${API}/api/v1/llm/models`;
const RESPONSES = `POST ${API}/api/v1/llm/responses`;
const CONTEXT = `GET ${ISSUER}/oauth2/context`;
const TOKEN = `POST ${discovery.token_endpoint}`;
const REVOKE = `POST ${discovery.revocation_endpoint}`;
const BRIEF = {
  summary: "Launch moves to May.",
  actionItems: [{ task: "Email the vendor", owner: "Sam", due: null }],
};

function deps(fetcher: Fetcher): Deps {
  return { config, fetch: fetcher, now: () => NOW };
}

function signedIn(overrides: Partial<Session> = {}) {
  const session: Session = {
    id: "session-1",
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAt: NOW + 300_000,
    user: { name: "Ada Member", email: "ada@example.com" },
    organization: { name: "Org B" },
    team: { name: "Default" },
    ...overrides,
  };
  const response = NextResponse.json({});
  writeCookie(response, appRequest("/").cookies, SESSION_COOKIE, session, config, 60);
  return cookieHeader(response);
}

function sessionAfter(result: NextResponse, previous: string) {
  return readCookie(
    appRequest("/", { cookie: cookieHeader(result, previous) }).cookies,
    SESSION_COOKIE,
    Session,
    config,
  );
}

function notice(result: NextResponse) {
  return new URL(result.headers.get("location") ?? "").searchParams.get("notice");
}

async function startLogin() {
  const { fetcher } = fakeFetch(oauthRoutes);
  const started = await login(
    appRequest("/api/auth/login", { method: "POST", origin: config.appUrl }),
    deps(fetcher),
  );
  const state = new URL(started.headers.get("location") ?? "").searchParams.get("state") ?? "";
  return { cookie: cookieHeader(started), state };
}

type SummarizeBody = { model?: string; text?: string };

/** A same-origin POST from the page rendered for session-1, as the browser sends it. */
function apiRequest(path: string, cookie: string, body: SummarizeBody = {}) {
  return appRequest(path, {
    method: "POST",
    cookie,
    origin: config.appUrl,
    session: "session-1",
    body: JSON.stringify(body),
  });
}

function summarizeRequest(
  cookie: string,
  body: SummarizeBody = {
    model: "openai:gpt-4.1-mini",
    text: "Notes: launch moves to May. Sam emails the vendor.",
  },
) {
  return apiRequest("/api/summarize", cookie, body);
}

describe("sign-in", () => {
  test("start at the authorization endpoint and remember state in a short-lived cookie", async () => {
    const { fetcher } = fakeFetch(oauthRoutes);
    const result = await login(
      appRequest("/api/auth/login", { method: "POST", origin: config.appUrl }),
      deps(fetcher),
    );
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toStartWith(discovery.authorization_endpoint);
    expect(result.cookies.get(`__Host-${LOGIN_COOKIE}.0`)).toMatchObject({
      httpOnly: true,
      secure: true,
      path: "/",
      maxAge: 600,
    });
  });

  test("refuse a cross-site sign-in request", async () => {
    const { fetcher } = fakeFetch(oauthRoutes);
    const result = await login(
      appRequest("/api/auth/login", { method: "POST", origin: "https://evil.test" }),
      deps(fetcher),
    );
    expect(result.status).toBe(403);
  });

  test("exchange the code, read the verified identity with the access token and store the session", async () => {
    const { cookie, state } = await startLogin();
    const { fetcher, calls } = fakeFetch({
      ...oauthRoutes,
      [TOKEN]: () => json(tokens("access-1")),
      [CONTEXT]: () => json(identity),
    });
    const result = await callback(
      appRequest(
        `/api/auth/callback?code=code-1&state=${state}&iss=${encodeURIComponent(ISSUER)}`,
        {
          cookie,
        },
      ),
      deps(fetcher),
    );
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("https://brief.test/");
    expect(result.cookies.get(`__Host-${LOGIN_COOKIE}.0`)?.maxAge).toBe(0);
    expect(sessionAfter(result, cookie)).toEqual({
      id: expect.any(String),
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: NOW + 300_000,
      user: { name: "Ada Member", email: "ada@example.com" },
      organization: { name: "Org B" },
      team: { name: "Default" },
    });
    const context = calls.find((call) => call.url.endsWith("/oauth2/context"));
    expect(context?.headers.get("authorization")).toBe("Bearer access-1");
  });

  test.each([
    ["access_denied", "denied"],
    ["invalid_client", "client_rejected"],
    ["server_error", "login_failed"],
  ])("show %s from the authorization server as %s", async (error, expected) => {
    const { cookie, state } = await startLogin();
    const { fetcher } = fakeFetch(oauthRoutes);
    const result = await callback(
      appRequest(
        `/api/auth/callback?error=${error}&state=${state}&iss=${encodeURIComponent(ISSUER)}`,
        { cookie },
      ),
      deps(fetcher),
    );
    expect(notice(result)).toBe(expected);
  });

  test("reject a callback whose state does not match", async () => {
    const { cookie } = await startLogin();
    const { fetcher, calls } = fakeFetch(oauthRoutes);
    const result = await callback(
      appRequest(`/api/auth/callback?code=code-1&state=forged&iss=${encodeURIComponent(ISSUER)}`, {
        cookie,
      }),
      deps(fetcher),
    );
    expect(notice(result)).toBe("login_failed");
    expect(calls).toHaveLength(0);
  });

  test.each([
    [400, "invalid_grant", "login_failed"],
    [401, "invalid_client", "client_rejected"],
  ])("report a %i %s code exchange as %s", async (status, error, expected) => {
    const { cookie, state } = await startLogin();
    const { fetcher } = fakeFetch({ ...oauthRoutes, [TOKEN]: () => json({ error }, status) });
    const result = await callback(
      appRequest(
        `/api/auth/callback?code=code-1&state=${state}&iss=${encodeURIComponent(ISSUER)}`,
        {
          cookie,
        },
      ),
      deps(fetcher),
    );
    expect(notice(result)).toBe(expected);
    expect(sessionAfter(result, cookie)).toBeNull();
  });

  test("still clear the session when MKA1 answers the revocation with an error", async () => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({ ...oauthRoutes, [REVOKE]: () => json({ error: "down" }, 503) });
    const result = await logout(
      appRequest("/api/auth/logout", { method: "POST", cookie, origin: config.appUrl }),
      deps(fetcher),
    );
    expect(notice(result)).toBe("signed_out");
    expect(sessionAfter(result, cookie)).toBeNull();
  });
});

describe("sign-out", () => {
  test("revoke the refresh token and clear the session", async () => {
    const cookie = signedIn();
    const { fetcher, calls } = fakeFetch({
      ...oauthRoutes,
      [REVOKE]: () => new Response(null, { status: 200 }),
    });
    const result = await logout(
      appRequest("/api/auth/logout", { method: "POST", cookie, origin: config.appUrl }),
      deps(fetcher),
    );
    expect(notice(result)).toBe("signed_out");
    expect(sessionAfter(result, cookie)).toBeNull();
    const revoked = calls.find((call) => call.url === discovery.revocation_endpoint);
    expect(new URLSearchParams(await revoked?.text()).get("token")).toBe("refresh-1");
  });

  test("still clear the session when revocation fails", async () => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({
      ...oauthRoutes,
      [REVOKE]: () => Promise.reject(new Error("offline")),
    });
    const result = await logout(
      appRequest("/api/auth/logout", { method: "POST", cookie, origin: config.appUrl }),
      deps(fetcher),
    );
    expect(sessionAfter(result, cookie)).toBeNull();
  });

  test("still clear the session when MKA1 answers the revocation with an error", async () => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({ ...oauthRoutes, [REVOKE]: () => json({ error: "down" }, 503) });
    const result = await logout(
      appRequest("/api/auth/logout", { method: "POST", cookie, origin: config.appUrl }),
      deps(fetcher),
    );
    expect(notice(result)).toBe("signed_out");
    expect(sessionAfter(result, cookie)).toBeNull();
  });
});

describe("models", () => {
  test("list enabled text models with the person's access token, never an API key", async () => {
    const { fetcher, calls } = fakeFetch({
      [MODELS]: () =>
        json({
          object: "list",
          data: [
            model("z-model"),
            model("embed", "embeddings"),
            model("plain", "llm", false),
            model("a-model", "llm", null),
          ],
        }),
    });
    const result = await models(apiRequest("/api/models", signedIn()), deps(fetcher));
    expect(await result.json()).toEqual({ models: ["a-model", "z-model"] });
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer access-1");
    expect(calls[0]?.headers.get("x-on-behalf-of")).toBeNull();
  });

  test("ask to sign in when there is no session", async () => {
    const { fetcher, calls } = fakeFetch({});
    const result = await models(apiRequest("/api/models", ""), deps(fetcher));
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({
      error: { reason: "expired", message: "Sign in to continue." },
    });
    expect(calls).toHaveLength(0);
  });

  test("refresh an expiring token, use the new one and save the rotated refresh token", async () => {
    const cookie = signedIn({ expiresAt: NOW + 10_000 });
    const { fetcher, calls } = fakeFetch({
      ...oauthRoutes,
      [TOKEN]: () => json(tokens("access-2", "refresh-2")),
      [MODELS]: () => json({ object: "list", data: [model("a-model")] }),
    });
    const result = await models(apiRequest("/api/models", cookie), deps(fetcher));
    expect(result.status).toBe(200);
    const refresh = calls.find((call) => call.url === discovery.token_endpoint);
    expect(Object.fromEntries(new URLSearchParams(await refresh?.text()))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      resource: ISSUER,
    });
    expect(calls.at(-1)?.headers.get("authorization")).toBe("Bearer access-2");
    expect(sessionAfter(result, cookie)).toMatchObject({
      accessToken: "access-2",
      refreshToken: "refresh-2",
      expiresAt: NOW + 300_000,
    });
  });

  test("keep the rotated refresh token even when the API call then fails", async () => {
    const cookie = signedIn({ expiresAt: NOW - 1 });
    const { fetcher } = fakeFetch({
      ...oauthRoutes,
      [TOKEN]: () => json(tokens("access-2", "refresh-2")),
      [MODELS]: () => json({ error: "boom" }, 500),
    });
    const result = await models(apiRequest("/api/models", cookie), deps(fetcher));
    expect(result.status).toBe(502);
    expect(sessionAfter(result, cookie)?.refreshToken).toBe("refresh-2");
  });

  test("end the session when the refresh is refused", async () => {
    const cookie = signedIn({ expiresAt: NOW - 1 });
    const { fetcher } = fakeFetch({
      ...oauthRoutes,
      [TOKEN]: () => json({ error: "invalid_grant" }, 400),
    });
    const result = await models(apiRequest("/api/models", cookie), deps(fetcher));
    expect(result.status).toBe(401);
    expect((await result.json()).error.reason).toBe("expired");
    expect(sessionAfter(result, cookie)).toBeNull();
  });

  test.each([
    [401, { error: "permission_denied" }, "unavailable", false],
    [401, { error: "organization_suspended" }, "unavailable", false],
    [401, { error: "Unauthorized" }, "expired", false],
    [403, { error: "inbound_ip_denied" }, "forbidden", true],
    [429, { error: "Rate limit exceeded" }, "rate_limited", true],
    [503, { error: "down" }, "upstream", true],
  ])("map a gateway %i %j to %s", async (status, body, reason, keepsSession) => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({ [MODELS]: () => json(body, status) });
    const result = await models(apiRequest("/api/models", cookie), deps(fetcher));
    expect((await result.json()).error.reason).toBe(reason);
    expect(sessionAfter(result, cookie) !== null).toBe(keepsSession);
  });

  test("report a connection failure without upstream details", async () => {
    const { fetcher } = fakeFetch({
      [MODELS]: () => Promise.reject(new Error("ECONNRESET at 10.0.0.1")),
    });
    const result = await models(apiRequest("/api/models", signedIn()), deps(fetcher));
    expect(result.status).toBe(502);
    expect(JSON.stringify(await result.json())).not.toContain("10.0.0.1");
  });
});

describe("summarize", () => {
  test("return a validated brief from structured output", async () => {
    const { fetcher, calls } = fakeFetch({
      [RESPONSES]: () => json(responseBody([{ type: "output_text", text: JSON.stringify(BRIEF) }])),
    });
    const result = await summarize(summarizeRequest(signedIn()), deps(fetcher));
    expect(await result.json()).toEqual({ brief: BRIEF });
    const sent = await calls[0]?.json();
    expect(sent).toMatchObject({
      model: "openai:gpt-4.1-mini",
      store: false,
      stream: false,
      text: { format: { type: "json_schema", name: "brief", strict: true } },
    });
    expect(sent.text.format.schema.required).toEqual(["summary", "actionItems"]);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer access-1");
  });

  test.each([
    ["a refusal", responseBody([{ type: "refusal", refusal: "No." }]), "refused"],
    ["invalid JSON", responseBody([{ type: "output_text", text: "not json" }]), "invalid_output"],
    [
      "extra fields",
      responseBody([{ type: "output_text", text: JSON.stringify({ ...BRIEF, extra: 1 }) }]),
      "invalid_output",
    ],
    [
      "a blank summary",
      responseBody([{ type: "output_text", text: JSON.stringify({ ...BRIEF, summary: " " }) }]),
      "invalid_output",
    ],
    [
      "an incomplete response",
      responseBody([{ type: "output_text", text: JSON.stringify(BRIEF) }], "incomplete"),
      "invalid_output",
    ],
  ])("reject %s", async (_name, body, reason) => {
    const { fetcher } = fakeFetch({ [RESPONSES]: () => json(body) });
    const result = await summarize(summarizeRequest(signedIn()), deps(fetcher));
    expect((await result.json()).error.reason).toBe(reason);
  });

  test("validate input before calling MKA1", async () => {
    const { fetcher, calls } = fakeFetch({});
    const short = await summarize(
      summarizeRequest(signedIn(), { model: "m", text: "too short" }),
      deps(fetcher),
    );
    expect(short.status).toBe(400);
    expect((await short.json()).error.message).toBe("Paste at least 20 characters.");
    const long = await summarize(
      summarizeRequest(signedIn(), { model: "m", text: "x".repeat(20_001) }),
      deps(fetcher),
    );
    expect(long.status).toBe(400);
    const noModel = await summarize(
      summarizeRequest(signedIn(), { text: "x".repeat(40) }),
      deps(fetcher),
    );
    expect(noModel.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test.each(["https://evil.test", "null"])("refuse a request from origin %s", async (origin) => {
    const { fetcher, calls } = fakeFetch({});
    const forged = appRequest("/api/summarize", {
      method: "POST",
      cookie: signedIn(),
      origin,
      session: "session-1",
      body: JSON.stringify({ model: "m", text: "x".repeat(40) }),
    });
    expect((await summarize(forged, deps(fetcher))).status).toBe(403);
    expect((await models(forged, deps(fetcher))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("ask a tab rendered for another session to reload instead of acting as this one", async () => {
    const cookie = signedIn({ id: "session-2" });
    const { fetcher, calls } = fakeFetch({});
    const result = await summarize(summarizeRequest(cookie), deps(fetcher));
    expect(result.status).toBe(409);
    expect((await result.json()).error.reason).toBe("stale");
    expect(sessionAfter(result, cookie)?.id).toBe("session-2");
    expect(calls).toHaveLength(0);
  });

  test("send the person to sign in again after the organization removes the app", async () => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({ [RESPONSES]: () => json({ error: "permission_denied" }, 401) });
    const result = await summarize(summarizeRequest(cookie), deps(fetcher));
    expect(result.status).toBe(401);
    expect((await result.json()).error.reason).toBe("unavailable");
    expect(sessionAfter(result, cookie)).toBeNull();
  });

  test("still clear the session when MKA1 answers the revocation with an error", async () => {
    const cookie = signedIn();
    const { fetcher } = fakeFetch({ ...oauthRoutes, [REVOKE]: () => json({ error: "down" }, 503) });
    const result = await logout(
      appRequest("/api/auth/logout", { method: "POST", cookie, origin: config.appUrl }),
      deps(fetcher),
    );
    expect(notice(result)).toBe("signed_out");
    expect(sessionAfter(result, cookie)).toBeNull();
  });
});
