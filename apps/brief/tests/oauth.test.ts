import { describe, expect, test } from "bun:test";
import {
  OAuthRefused,
  SCOPES,
  authorizeUrl,
  codeChallenge,
  discover,
  exchangeCode,
  readCallback,
  revoke,
} from "@/lib/oauth";
import { ISSUER, config, discovery, fakeFetch, json, oauthRoutes, tokens } from "./fixtures";

const login = { state: "state-1", verifier: "verifier-1" };

function callbackParams(values: Record<string, string>) {
  return new URLSearchParams({ state: "state-1", iss: ISSUER, ...values });
}

describe("PKCE and the authorization request", () => {
  test("derive the S256 challenge from RFC 7636 appendix B", () => {
    expect(codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  test("ask for a code with PKCE, the app's scopes and the API resource", () => {
    const url = new URL(authorizeUrl(discovery, config, login));
    expect(`${url.origin}${url.pathname}`).toBe(discovery.authorization_endpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "https://brief.test/api/auth/callback",
      scope: SCOPES,
      state: "state-1",
      code_challenge: codeChallenge("verifier-1"),
      code_challenge_method: "S256",
      resource: ISSUER,
    });
  });

  test("refuse discovered endpoints that are not HTTPS", async () => {
    const other = { ...config, issuer: "https://plain.test/api/v1/authentication" };
    const { fetcher } = fakeFetch({
      [`GET ${other.issuer}/.well-known/openid-configuration`]: () =>
        json({ ...discovery, issuer: other.issuer, token_endpoint: "http://plain.test/token" }),
    });
    expect(discover(other, fetcher)).rejects.toThrow();
  });

  test("refuse a discovery document for another issuer", async () => {
    const other = { ...config, issuer: "https://elsewhere.test/api/v1/authentication" };
    const { fetcher } = fakeFetch({
      [`GET ${other.issuer}/.well-known/openid-configuration`]: () => json(discovery),
    });
    expect(discover(other, fetcher)).rejects.toThrow("issuer");
  });
});

describe("the authorization response", () => {
  test("accept a code only with the expected state and issuer", () => {
    expect(readCallback(callbackParams({ code: "code-1" }), login, ISSUER)).toEqual({
      kind: "code",
      code: "code-1",
      verifier: "verifier-1",
    });
    expect(
      readCallback(callbackParams({ code: "code-1", state: "forged" }), login, ISSUER),
    ).toEqual({
      kind: "invalid",
    });
    expect(
      readCallback(callbackParams({ code: "code-1", iss: "https://evil.test" }), login, ISSUER),
    ).toEqual({
      kind: "invalid",
    });
    const withoutIssuer = new URLSearchParams({ state: "state-1", code: "code-1" });
    expect(readCallback(withoutIssuer, login, ISSUER)).toEqual({ kind: "invalid" });
    expect(readCallback(callbackParams({ code: "code-1" }), null, ISSUER)).toEqual({
      kind: "invalid",
    });
    expect(readCallback(callbackParams({}), login, ISSUER)).toEqual({ kind: "invalid" });
  });

  test("report consent denial and other refusals", () => {
    expect(readCallback(callbackParams({ error: "access_denied" }), login, ISSUER)).toEqual({
      kind: "denied",
    });
    expect(readCallback(callbackParams({ error: "invalid_client" }), login, ISSUER)).toEqual({
      kind: "refused",
      error: "invalid_client",
    });
  });
});

describe("the token endpoint", () => {
  test("exchange a code with client_secret_basic, the verifier and the resource", async () => {
    const { fetcher, calls } = fakeFetch({
      ...oauthRoutes,
      [`POST ${discovery.token_endpoint}`]: () => json(tokens("access-1")),
    });
    expect((await exchangeCode(config, fetcher, "code-1", "verifier-1")).access_token).toBe(
      "access-1",
    );
    const call = calls.at(-1);
    expect(call?.headers.get("authorization")).toBe(`Basic ${btoa("client-1:secret-1")}`);
    expect(Object.fromEntries(new URLSearchParams(await call?.text()))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: "https://brief.test/api/auth/callback",
      code_verifier: "verifier-1",
      resource: ISSUER,
    });
  });

  test("surface a refusal with its OAuth error code", async () => {
    const { fetcher } = fakeFetch({
      ...oauthRoutes,
      [`POST ${discovery.token_endpoint}`]: () => json({ error: "invalid_grant" }, 400),
    });
    const refusal = await exchangeCode(config, fetcher, "code-1", "verifier-1").catch(
      (cause) => cause,
    );
    expect(refusal).toBeInstanceOf(OAuthRefused);
    expect(refusal).toMatchObject({ status: 400, error: "invalid_grant" });
  });

  test("report a failed revocation", async () => {
    const { fetcher } = fakeFetch({
      ...oauthRoutes,
      [`POST ${discovery.revocation_endpoint}`]: () => json({ error: "down" }, 503),
    });
    await expect(revoke(config, fetcher, "refresh-1")).rejects.toThrow("503");
  });
});
