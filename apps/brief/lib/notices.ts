/** Messages shown on the sign-in screen after a redirect, keyed by the `notice` query parameter. */
export const NOTICES = {
  signed_out: "You signed out of Brief.",
  denied: "Sign-in was cancelled, so Brief can't use your MKA1 account.",
  unavailable:
    "Brief isn't available to your organization. An organization admin can add it from the app catalog in the MKA1 console.",
  client_rejected:
    "MKA1 refused Brief's app credentials. The app may not be approved yet or may be suspended. Whoever deploys Brief should also check its client ID and secret.",
  expired: "Your session ended. Sign in again to continue.",
  login_failed: "Sign-in couldn't be completed. Try again.",
  upstream: "MKA1 couldn't be reached. Try again in a moment.",
} as const;

export type Notice = keyof typeof NOTICES;

export function isNotice(value: string | string[] | undefined): value is Notice {
  return value !== undefined && !Array.isArray(value) && Object.hasOwn(NOTICES, value);
}
