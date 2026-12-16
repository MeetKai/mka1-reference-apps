import { describe, expect, test } from "bun:test";
import nextConfig from "../next.config";
import { ConfigError, loadConfig } from "@/lib/config";

const env = {
  APP_URL: "https://brief.example.com/",
  MKA1_API_URL: "https://apigw-staging.mka1.com",
  MKA1_CLIENT_ID: "client-1",
  MKA1_CLIENT_SECRET: "secret-1",
  SESSION_SECRET: "a-session-secret-with-at-least-32-chars",
};

describe("configuration", () => {
  test("derive the issuer, redirect URI and secure cookies", () => {
    expect(loadConfig(env)).toMatchObject({
      appUrl: "https://brief.example.com",
      issuer: "https://apigw-staging.mka1.com/api/v1/authentication",
      redirectUri: "https://brief.example.com/api/auth/callback",
      secureCookies: true,
    });
  });

  test("normalize URLs written in capitals", () => {
    const loaded = loadConfig({
      ...env,
      APP_URL: "HTTPS://Brief.Example.com/",
      MKA1_API_URL: "HTTPS://APIGW-Staging.mka1.com/",
    });
    expect(loaded).toMatchObject({
      appUrl: "https://brief.example.com",
      apiUrl: "https://apigw-staging.mka1.com",
      secureCookies: true,
    });
  });

  test("allow plain HTTP for Brief only on this machine", () => {
    expect(loadConfig({ ...env, APP_URL: "http://localhost:3000" }).secureCookies).toBe(false);
    expect(() => loadConfig({ ...env, APP_URL: "http://brief.example.com" })).toThrow(ConfigError);
  });

  test("require HTTPS to MKA1 so tokens never travel in cleartext", () => {
    expect(() => loadConfig({ ...env, MKA1_API_URL: "http://apigw.test" })).toThrow("MKA1_API_URL");
    expect(() =>
      loadConfig({ ...env, MKA1_ISSUER: "http://apigw.test/api/v1/authentication" }),
    ).toThrow("MKA1_ISSUER");
  });

  test("name missing settings and placeholders without echoing values", () => {
    expect(() =>
      loadConfig({ ...env, MKA1_CLIENT_SECRET: "<client-secret>", SESSION_SECRET: "short" }),
    ).toThrow("Set MKA1_CLIENT_SECRET, SESSION_SECRET in the environment");
  });

  // With no-referrer, browsers send `Origin: null` on form posts and the CSRF check refuses sign-in.
  test("keep a referrer policy that lets same-origin form posts carry their origin", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const policy = rules
      .flatMap((rule) => rule.headers)
      .find((header) => header.key === "Referrer-Policy");
    expect(policy?.value).toBe("same-origin");
  });
});
