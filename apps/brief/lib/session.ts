import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { NextResponse } from "next/server";
import { z } from "zod";
import type { Config } from "./config";

export const SESSION_COOKIE = "brief_session";
export const LOGIN_COOKIE = "brief_login";

// Browsers cap one cookie near 4 KB and an ML-DSA-signed access token alone
// is larger, so a sealed value is split across numbered cookies.
const CHUNK_SIZE = 3800;
const MAX_CHUNKS = 4;

export const Session = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  /** Epoch milliseconds when the access token expires. */
  expiresAt: z.number(),
  user: z.object({ name: z.string(), email: z.string() }),
  organization: z.object({ name: z.string() }),
  team: z.object({ name: z.string() }),
});
export type Session = z.infer<typeof Session>;

/** The state and PKCE verifier of a sign-in that has not come back yet. */
export const PendingLogin = z.object({ state: z.string().min(1), verifier: z.string().min(1) });
export type PendingLogin = z.infer<typeof PendingLogin>;

/** Read access to request cookies: NextRequest.cookies or next/headers cookies(). */
export type CookieJar = { get(name: string): { value: string } | undefined };

type CookieOptions = { maxAge: number; path?: string };

function key(secret: string) {
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM; the cookie name is bound as associated data so values cannot be swapped. */
export function seal(plaintext: string, secret: string, name: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  cipher.setAAD(Buffer.from(name));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function unseal(sealed: string, secret: string, name: string): string | null {
  const raw = Buffer.from(sealed, "base64url");
  if (raw.length < 29) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(secret), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function chunkName(name: string, index: number) {
  return `${name}.${index}`;
}

export function readCookie<T>(
  jar: CookieJar,
  name: string,
  schema: z.ZodType<T>,
  config: Config,
): T | null {
  let sealed = "";
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    const chunk = jar.get(chunkName(name, index));
    if (!chunk) break;
    sealed += chunk.value;
  }
  const plaintext = sealed ? unseal(sealed, config.sessionSecret, name) : null;
  if (plaintext === null) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(plaintext));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeCookie<T>(
  response: NextResponse,
  jar: CookieJar,
  name: string,
  value: T,
  config: Config,
  options: CookieOptions,
) {
  const sealed = seal(JSON.stringify(value), config.sessionSecret, name);
  const count = Math.ceil(sealed.length / CHUNK_SIZE);
  if (count > MAX_CHUNKS) throw new Error(`${name} is too large for cookies`);
  for (let index = 0; index < count; index += 1) {
    response.cookies.set(
      chunkName(name, index),
      sealed.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
      {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "lax",
        path: options.path ?? "/",
        maxAge: options.maxAge,
      },
    );
  }
  clearChunks(response, jar, name, count, options.path);
}

export function clearCookie(response: NextResponse, jar: CookieJar, name: string, path?: string) {
  clearChunks(response, jar, name, 0, path);
}

function clearChunks(
  response: NextResponse,
  jar: CookieJar,
  name: string,
  from: number,
  path = "/",
) {
  for (let index = from; index < MAX_CHUNKS; index += 1) {
    const chunk = chunkName(name, index);
    if (jar.get(chunk)) response.cookies.set(chunk, "", { path, maxAge: 0 });
  }
}
