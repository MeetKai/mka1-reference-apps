import { describe, expect, test } from "bun:test";
import { NextResponse } from "next/server";
import {
  LOGIN_COOKIE,
  SESSION_COOKIE,
  Session,
  readCookie,
  seal,
  unseal,
  writeCookie,
} from "@/lib/session";
import { config, cookieHeader, appRequest } from "./fixtures";

const session: Session = {
  id: "session-1",
  // ML-DSA-65 access tokens are about 5 KB.
  accessToken: "a".repeat(5200),
  refreshToken: "refresh-1",
  expiresAt: 1_800_000_000_000,
  user: { name: "Ada Member", email: "ada@example.com" },
  organization: { name: "Org B" },
  team: { name: "Default" },
};

function store(value: Session, previous = "") {
  const response = NextResponse.json({});
  writeCookie(
    response,
    appRequest("/", { cookie: previous }).cookies,
    SESSION_COOKIE,
    value,
    config,
    60,
  );
  return response;
}

describe("sealed cookies", () => {
  test("round-trip and reject tampering, another cookie name and another secret", () => {
    const sealed = seal("hello", config.sessionSecret, SESSION_COOKIE);
    expect(unseal(sealed, config.sessionSecret, SESSION_COOKIE)).toBe("hello");
    const tampered = `${sealed.slice(0, -2)}${sealed.endsWith("AA") ? "BB" : "AA"}`;
    expect(unseal(tampered, config.sessionSecret, SESSION_COOKIE)).toBeNull();
    expect(unseal(sealed, config.sessionSecret, LOGIN_COOKIE)).toBeNull();
    expect(unseal(sealed, "another-secret-that-is-at-least-32-chars", SESSION_COOKIE)).toBeNull();
    expect(unseal("short", config.sessionSecret, SESSION_COOKIE)).toBeNull();
  });

  test("split a large session across httpOnly cookies and read it back", () => {
    const response = store(session);
    const cookies = response.cookies.getAll();
    expect(cookies.length).toBeGreaterThan(1);
    for (const cookie of cookies) {
      expect(cookie.value.length).toBeLessThanOrEqual(3800);
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60,
      });
    }
    const jar = appRequest("/", { cookie: cookieHeader(response) }).cookies;
    expect(readCookie(jar, SESSION_COOKIE, Session, config)).toEqual(session);
  });

  test("clear chunks a smaller session no longer uses", () => {
    const large = cookieHeader(store(session));
    const response = store({ ...session, accessToken: "short" }, large);
    expect(response.cookies.get(`__Host-${SESSION_COOKIE}.1`)?.maxAge).toBe(0);
    const jar = appRequest("/", { cookie: cookieHeader(response, large) }).cookies;
    expect(readCookie(jar, SESSION_COOKIE, Session, config)?.accessToken).toBe("short");
  });

  test("ignore missing, garbled or wrongly shaped cookies", () => {
    expect(readCookie(appRequest("/").cookies, SESSION_COOKIE, Session, config)).toBeNull();
    const garbled = appRequest("/", { cookie: `__Host-${SESSION_COOKIE}.0=not-a-sealed-value` });
    expect(readCookie(garbled.cookies, SESSION_COOKIE, Session, config)).toBeNull();
    const incomplete = seal(
      JSON.stringify({ accessToken: "x" }),
      config.sessionSecret,
      SESSION_COOKIE,
    );
    const jar = appRequest("/", { cookie: `__Host-${SESSION_COOKIE}.0=${incomplete}` }).cookies;
    expect(readCookie(jar, SESSION_COOKIE, Session, config)).toBeNull();
  });
});
