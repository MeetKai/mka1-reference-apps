# Cryptography inventory

This repository contains three reference applications (`apps/ticket-triage`, `apps/csv-analyst`, `apps/brief`). None implements a cryptographic primitive, protocol, certificate handling or password hashing; none offers encryption, signing or key handling to users. Brief calls standard algorithms from the Node.js `node:crypto` module to protect its own session cookie and its OAuth sign-in (listed below). No configuration value selects an algorithm, key size, curve, hash, TLS version, or cipher suite.

## Security-relevant uses

| Where | What | Algorithm / library | Notes |
| --- | --- | --- | --- |
| `apps/*/workflow.py` (`SDK(server_url=...)`) | TLS client connection to the MKA1 API | TLS with library defaults, via `meetkai-mka1` → `httpx` → Python `ssl` + `certifi` CA bundle | Certificate verification is on; nothing in this repository disables or configures it. `MKA1_SERVER_URL` selects the endpoint only. |
| `apps/*/.env` (`MKA1_API_KEY`) | Bearer credential sent to the API | None generated here | Supplied by the operator; read from the environment and sent in the `Authorization` header by the SDK. Never written to disk or logs by the apps. |
| `apps/csv-analyst/workflow.py` (`session_token`) | Sandbox session token | None generated here | Issued by the MKA1 API when a sandbox session is created and passed back unchanged on later calls. |
| `apps/brief/lib/session.ts` (`seal`, `unseal`) | Encrypts and authenticates the session and sign-in cookies | AES-256-GCM, 96-bit random IV, cookie name as associated data; key is SHA-256 of `SESSION_SECRET` (`node:crypto`) | Fixed in code. `SESSION_SECRET` is an operator-supplied random value; it never leaves the server. |
| `apps/brief/lib/oauth.ts` (`newLogin`, `codeChallenge`) | OAuth `state` and PKCE verifier, and the S256 code challenge | 32 random bytes each from `randomBytes`; SHA-256 (RFC 7636 S256) | Required by the MKA1 authorization server. |
| `apps/brief/lib/oauth.ts` (token requests) | Client authentication to the MKA1 token and revocation endpoints | HTTP Basic (`client_secret_basic`) over TLS | `MKA1_CLIENT_SECRET` is operator-supplied, read from the environment and never sent to the browser. |
| `apps/brief/lib/oauth.ts`, `lib/mka1.ts` (`fetch`, `@meetkai/mka1`) | TLS client connections to the MKA1 gateway and authorization server | TLS with Node.js defaults (`fetch`) | Certificate verification is on; nothing in this repository configures it. |
| `apps/brief` access and refresh tokens | Bearer credentials issued by MKA1 | None generated or verified here | Stored only in the encrypted cookie. Signatures (ML-DSA-65) are verified by MKA1, not by Brief. |

## Non-security uses (identifiers only)

| Where | What | Library |
| --- | --- | --- |
| `apps/ticket-triage/workflow.py:81` | `X-On-Behalf-Of` demo identity (`triage-demo-<uuid4>`) | `uuid.uuid4()` |
| `apps/csv-analyst/workflow.py:119` | `X-On-Behalf-Of` demo identity (`csv-demo-<uuid4>`) | `uuid.uuid4()` |
| `apps/csv-analyst/app.py:130` | In-process job id | `uuid.uuid4()` |
| `apps/brief/lib/handlers.ts` (`finishLogin`) | Per-sign-in session id that lets a page prove which session it shows | `randomBytes(16)` (`node:crypto`) |

## Dependencies that perform cryptography

From `apps/*/uv.lock`: `httpx` (TLS via `ssl`), `certifi` (CA bundle), `anyio`/`h11`/`idna` (transport, no crypto of their own). No `cryptography`, JWT, bcrypt/argon2, NaCl, or other crypto packages are present.

From `apps/brief/bun.lock`: no dedicated cryptography packages. Brief's code uses the Node.js runtime's built-in `node:crypto` and TLS. `next` uses `node:crypto` internally for its own features, such as build hashes and Server Action encryption; Brief defines no Server Actions and configures none of them.

## Keeping this current

Any new use of `hashlib`, `hmac`, `secrets`, `ssl`, `cryptography`, `node:crypto`, Web Crypto, JWT libraries, or TLS settings must be added to this file. Do not add algorithm-selecting configuration.
