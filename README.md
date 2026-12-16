# MKA1 reference apps

Runnable applications built with the MKA1 API and its published SDKs. Each app has a browser interface, fictional sample data, its own dependencies, and setup instructions. Clone this repository and run any app independently.

| Application | What you can do | API features |
| --- | --- | --- |
| [Ticket triage](apps/ticket-triage/) | Turn a customer-support ticket into a team, priority, rationale, and suggested next action | Responses and structured output |
| [CSV analyst](apps/csv-analyst/) | Upload a CSV, ask a question, and download an HTML analysis report | Responses, shell tools, and sandbox file operations |
| [Brief](apps/brief/) | Sign in with an MKA1 account, then turn notes into a summary and action items | OAuth sign-in with PKCE, Responses and structured output |

## Start an app

Install Python 3.12 or later and [uv](https://docs.astral.sh/uv/getting-started/installation/). Get an API key and a model enabled in your MKA1 organization. CSV analyst also requires sandbox capacity.

```bash
cd apps/ticket-triage
uv sync --locked
cp .env.example .env
```

Edit `.env` to set your API key, gateway URL, and model. Then run:

```bash
uv run uvicorn app:app --host 127.0.0.1 --port 8001
```

Open <http://127.0.0.1:8001>. For CSV analysis, follow [its setup instructions](apps/csv-analyst/README.md) and use port 8002.

Brief is a TypeScript (Next.js) app that people sign in to with their MKA1 account, and it can be hosted on Vercel. It needs [Bun](https://bun.sh) and an OAuth app registered in the MKA1 console; follow [its setup instructions](apps/brief/README.md).

These apps call the real API. Requests use your organization's model and sandbox resources. Start with the included fictional data. In the Python apps, API keys stay in the Python server; the browser does not receive them. Each request uses a separate demo end-user identity in `X-On-Behalf-Of`. Brief has no API key: it calls the API with each signed-in person's OAuth access token, kept server-side in an encrypted cookie.

## How the code is organized

Each app is self-contained:

- `app.py` serves the browser interface, validates requests, and handles errors.
- `workflow.py` calls the SDK and validates the result.
- `static/` contains the interface without a frontend build step.
- `tests/` covers validation, failure handling, and the API boundary with simulated upstream responses.
- `uv.lock` fixes dependency versions for reproducible installation.

Brief follows the same split in TypeScript: `lib/` holds the OAuth, session and SDK code, `app/` the Next.js routes and interface, `tests/` Bun tests, and `bun.lock` its dependency versions.

There is no shared application package or dependency on a local SDK checkout. You can copy an app directory into a separate repository.

## Run the checks

Run these commands inside each Python app directory:

```bash
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run pytest -q
```

For Brief, run these inside `apps/brief`:

```bash
bun install --frozen-lockfile
bun run lint
bun run format:check
bun run typecheck
bun test
```

Automated tests use no credentials and make no model calls. The per-app README includes a manual acceptance test against a live cluster.

The [GitHub Actions template](ci/github-actions.yml) runs these checks for every app. To enable it, a maintainer with workflow permissions can move it to `.github/workflows/checks.yml`.

## Before hosting for other users

Ticket triage and CSV analyst are local reference applications. They bind to localhost and reject cross-origin browser submissions. To host one, add application authentication, map authenticated users to authorized end-user identities, enforce per-user quotas, and configure your reverse proxy and allowed hosts. Keep API keys server-side. Brief is built to be hosted: people sign in with MKA1 OAuth and each request runs under their own permissions and organization quotas. For CSV analysis, enforce any required network and filesystem restrictions through your sandbox infrastructure; model instructions are not an isolation boundary.

`store=False` disables response storage requested by these apps. It does not establish an organization-wide data retention policy or control provider logging. Review your cluster's configuration before uploading customer data.

See the [MKA1 API documentation](https://docs.mka1.com) for API keys, model access, and sandbox configuration.

## License

[Apache License 2.0](LICENSE).
