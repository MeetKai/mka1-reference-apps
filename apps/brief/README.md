# Brief

Paste meeting notes or a document and get a short summary plus the action items in it. People sign in with their MKA1 account. Brief calls the API with that person's OAuth access token, so requests run under their permissions, are billed to their organization and are reported under the app.

Brief is a third-party-style OAuth app: one organization registers it in the MKA1 console, a cluster admin approves it, and other organizations add it from the app catalog. Unlike the other apps in this repository it is TypeScript (Next.js), so it can be hosted on Vercel.

## How sign-in works

1. **Sign in with MKA1** posts to `/api/auth/login`. Brief creates a random `state` and an S256 PKCE verifier, stores them in an encrypted cookie for ten minutes and redirects to the authorization endpoint from the issuer's discovery document.
2. The person signs in on the MKA1 console, picks a workspace and consents. MKA1 redirects to `/api/auth/callback`.
3. Brief checks `state` and the `iss` parameter, then exchanges the code with the client secret (HTTP Basic) and the verifier.
4. Brief reads the person's name, organization and team from `GET <issuer>/oauth2/context` (`sdk.auth.oauth.getContext`) and stores the tokens and identity in an encrypted, httpOnly session cookie (`__Host-` prefixed over HTTPS). There is no database.
5. The page calls Brief's own `POST /api/models` and `POST /api/summarize`, which check the request's origin and the session the page was rendered for. They call MKA1 (`sdk.llm.models.list`, `sdk.llm.responses.create`) with the access token as the bearer credential. Brief has no API key. Starting 30 seconds before the access token expires, Brief uses the refresh token and saves the replacement in the same response.
6. **Sign out** asks MKA1 to revoke the refresh token and clears the session. If MKA1 does not confirm the revocation, Brief still clears its session and logs a warning.

The summary uses the Responses API with a strict JSON schema (`lib/mka1.ts`). Brief validates the result before showing it and rejects refusals, incomplete responses, invalid JSON and extra fields.

## What MKA1 enforces

Read from the source on December 15, 2026 (`MeetKai/mk-authentication` `src/oauth/` and `src/custom-endpoints/oauth-apps.ts`, `MeetKai/mka1-kong` `mk-authentication-plugin`, `MeetKai/mkllm-gateway` routes) and staging's discovery document:

| Topic | Behavior |
| --- | --- |
| Issuer and discovery | Staging issuer is `https://apigw-staging.mka1.com/api/v1/authentication`. Discovery is at `<issuer>/.well-known/openid-configuration`; authorize, token and revoke endpoints are under `<issuer>/oauth2/`. Production uses `https://apigw.mka1.com` in the same way. |
| Grant | Authorization code with mandatory S256 PKCE, then refresh tokens. No client credentials grant. Every request carries `resource=<issuer>`. Authorization codes expire after two minutes. The callback includes `iss` (RFC 9207). |
| Client authentication | Apps an organization registers are confidential clients using `client_secret_basic`. The console shows the client secret once, and it can be rotated there. |
| Scopes | Every organization-registered app gets exactly `openid profile email offline_access read:responses write:responses`; apps cannot choose others yet. Listing models needs only a valid token. Creating a response needs `write:responses`. |
| Token lifetimes | Access tokens last 300 seconds. Refresh authorization lasts seven days from consent; refresh tokens rotate, are single-use, and replaying one revokes that user's refresh tokens for the app. The parent console session can shorten both. |
| Signing | Access and ID tokens are signed with ML-DSA-65. Brief does not verify tokens itself; the gateway does. An access token is about 5 KB, so the encrypted session spans two cookies. |
| App status | `testing` → `in_review` → `active`, plus `rejected` and `suspended`. A new app is created disabled, and **only an `active` app can issue or use tokens**, so nobody can sign in while it is in testing or review, including its own organization. Changing redirect URIs on an active app sends it back to review. |
| Who may authorize | Once the app is active, members of the organization that registered it, and members of organizations whose owner or admin added it from the catalog. Consent also requires a workspace role that can grant the app's scopes. Removing the app stops its tokens at the next call. |
| Redirect URIs | Exact matches only. HTTPS, or HTTP on `localhost`, `127.0.0.1` or `[::1]` for local development. One app cannot mix HTTPS and loopback URIs, so register a separate app for local development. HTTPS URIs cannot point at localhost. |
| Gateway | Kong accepts the access token (`typ: at+jwt`) as a bearer credential, validates it with mk-authentication on every request and sets `X-App-ID` to the app's client ID, replacing any value the caller sent. Usage is reported under that app. `X-On-Behalf-Of` is rejected with OAuth tokens. |
| SDK | `@meetkai/mka1` 0.70.9 accepts the OAuth access token as `bearerAuth`; no separate fetch is needed. |

How refusals reach Brief, and what it shows:

| Situation | What MKA1 does | What Brief shows |
| --- | --- | --- |
| Person cancels consent | Redirects with `error=access_denied` | "Sign-in was cancelled" |
| App not active (testing, in review, suspended) or wrong client secret | Refuses the client: at authorize (an MKA1 error page, or a redirect with `invalid_client` or `unauthorized_client`) or at token exchange (`invalid_client`) | "MKA1 refused Brief's app credentials" |
| Person's organization has not added the app | Approving on the console's consent page fails with "Your organization hasn't added this app"; the person stays there or cancels | "Sign-in was cancelled" if they cancel |
| Refresh refused or failed (expired, revoked, app removed, or no answer) | Token endpoint returns `invalid_grant`, or the request fails | Clears the session: "Your session ended. Sign in again." Brief never retries a refresh token that may already be spent. |
| Access token rejected | Gateway returns 401 | Clears the session: "Your session ended. Sign in again." |
| Organization removes the app, or is suspended, while the access token is still valid | Gateway returns 401 with `permission_denied` (or `organization_suspended`) | Clears the session: "Brief isn't available to your organization" |
| No text models enabled | Model list is empty | Asks the person to have an admin enable a model |
| Gateway 403, 429 or 5xx, or a gateway timeout | — | A specific message; the session is kept |
| Someone signed in again in another tab | — | The older tab reloads instead of acting as the new session |

## Run locally

You need [Bun](https://bun.sh) 1.3 or later and a separate OAuth app registered with a loopback redirect URI.

1. In the MKA1 console (`https://platform-staging.mka1.com`), open **Organization → OAuth apps → Register app**. Name it, for example, "Brief (local)", and set the redirect URI to `http://localhost:3000/api/auth/callback`. Copy the client ID and secret.
2. Submit the app for review and ask a cluster admin to approve it. It cannot issue tokens until it is active.
3. From this directory:

   ```bash
   bun install --frozen-lockfile
   cp .env.example .env.local
   ```

4. Edit `.env.local`: set `MKA1_CLIENT_ID`, `MKA1_CLIENT_SECRET`, and `SESSION_SECRET` (`openssl rand -base64 32`). Keep `APP_URL=http://localhost:3000` and `MKA1_API_URL=https://apigw-staging.mka1.com`.
5. Run `bun run dev` and open <http://localhost:3000>.

## Deploy on Vercel

1. Import this repository in Vercel and set **Root Directory** to `apps/brief`. Vercel detects Next.js and Bun from `bun.lock`; no other build settings are needed.
2. Register the app in the console (see the checklist below) with the redirect URI `https://<project>.vercel.app/api/auth/callback`, using the production domain Vercel assigned.
3. Set these environment variables for the Production environment, then redeploy:

   | Variable | Value |
   | --- | --- |
   | `APP_URL` | `https://<project>.vercel.app` |
   | `MKA1_API_URL` | `https://apigw-staging.mka1.com` |
   | `MKA1_CLIENT_ID` | Client ID from the console |
   | `MKA1_CLIENT_SECRET` | Client secret from the console (mark it sensitive) |
   | `SESSION_SECRET` | Output of `openssl rand -base64 32` |

   `MKA1_ISSUER` is optional and defaults to `MKA1_API_URL` plus `/api/v1/authentication`.

Preview deployments get other URLs that are not registered redirect URIs, so sign-in works only on the production domain. Changing `SESSION_SECRET` signs everyone out.

## Staging end-to-end checklist

Use three organizations on staging: A registers Brief, B adds it, C does not. Each step lists what to expect.

1. **Register.** An org A owner or admin opens `https://platform-staging.mka1.com` → **Organization → OAuth apps → Register app**, enters the name "Brief", a description, the homepage `https://<project>.vercel.app`, an HTTPS icon URL and the redirect URI `https://<project>.vercel.app/api/auth/callback`. Copy the client ID and secret into Vercel and redeploy. The app is in `testing`.
2. **Sign-in while testing is refused.** An org A member opens Brief and signs in. Expect MKA1 to refuse the client and Brief to show "MKA1 refused Brief's app credentials" (or an error page from MKA1). The source creates new apps disabled and lets only `active` apps issue tokens, so the owning organization cannot sign in during testing either.
3. **Approve.** Org A submits the app for review. A cluster admin approves it under app reviews. The app is `active`.
4. **Org A signs in.** The org A member signs in, consents for their workspace, and sees their name, "Org A" and their team. Choose a model, paste notes such as the sample below, and select **Summarize**. Expect a summary and action items.
5. **Org B adds it.** An org B owner or admin adds Brief from the app catalog. An org B member sees Brief on the console Home page, opens it, signs in, consents and summarizes.
6. **Org C is refused.** An org C member signs in. Approving on the console consent page with their org C workspace fails with "Your organization hasn't added this app. Ask an organization admin to add it." If they cancel, Brief shows "Sign-in was cancelled".
7. **Usage is attributed.** An org B admin opens **Admin → Usage**. Org B's requests from step 5 appear with Brief's client ID in the **App** breakdown. Org A's requests appear only in org A.
8. **Removal cuts access.** Org B's member signs in again, summarizes once, then org B's admin removes Brief. Within about four and a half minutes of that sign-in, the member selects **Summarize** again. Expect Brief to clear the session and show "Brief isn't available to your organization". Later than that, Brief refreshes first (it starts 30 seconds before the five-minute access token expires), the refresh is refused, and Brief shows "Your session ended" instead. Either way, signing in again stops at the consent page as in step 6.
9. **Sign out.** In org A, select **Sign out**. Brief revokes the refresh token and returns to the sign-in screen.

Also check: cancelling consent shows "Sign-in was cancelled", and an organization with no enabled text models shows the no-models message after sign-in.

Sample notes:

```text
Launch sync, May 4. Attendees: Priya, Sam, Lee.
The beta launch moves from May 12 to May 19 because the billing fix is not ready.
Sam will email the payment vendor about the refund API by Friday.
Lee owns the release notes. Priya will confirm the new date with marketing.
```

## Checks

```bash
bun install --frozen-lockfile
bun run lint
bun run format:check
bun run typecheck
bun test
```

Tests use no credentials and make no network calls. They cover PKCE, state and issuer checks, the code exchange, the session cookie (encryption, tampering, splitting), refresh and rotation, refusal states, and the API boundary with simulated gateway and SDK responses. The staging checklist above exercises the real flow.

## Limits

Text is limited to 20,000 characters and summaries to 20 action items. The summarize route allows 60 seconds: up to 10 seconds for a token refresh and 45 for the model. Brief keeps no notes or summaries; `store: false` asks MKA1 not to store the response. Signing out revokes the refresh token, but an access token already issued remains valid until it expires (at most five minutes). Two tabs refreshing the same session at the same moment can spend the refresh token twice; MKA1 then revokes it and the person signs in again. Serializing refreshes across tabs and serverless instances would need shared storage, which this app deliberately does not have.
