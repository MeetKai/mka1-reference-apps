import { z } from "zod";

/** What Brief's API routes return. Safe to import in the browser: no SDK, no secrets. */

export const MIN_TEXT_LENGTH = 20;
export const MAX_TEXT_LENGTH = 20_000;

export const Brief = z.strictObject({
  summary: z.string().trim().min(1).max(1200),
  actionItems: z
    .array(
      z.strictObject({
        task: z.string().trim().min(1).max(300),
        owner: z.string().trim().max(100).nullable(),
        due: z.string().trim().max(100).nullable(),
      }),
    )
    .max(20),
});
export type Brief = z.infer<typeof Brief>;

export const ModelsBody = z.object({ models: z.array(z.string()) });
export const BriefBody = z.object({ brief: Brief });
export const ErrorBody = z.object({ error: z.object({ reason: z.string(), message: z.string() }) });

/** Carries the session id the page was rendered with, so a stale tab cannot act as another account. */
export const SESSION_HEADER = "x-brief-session";

/** Failure reasons after which Brief has cleared the session and the person must sign in again. */
export const SIGN_IN_AGAIN = new Set(["expired", "unavailable"]);
