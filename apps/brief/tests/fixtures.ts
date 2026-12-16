import { NextRequest, type NextResponse } from "next/server";
import type { Config } from "@/lib/config";
import type { Fetcher } from "@/lib/oauth";

export const ISSUER = "https://apigw.test/api/v1/authentication";
export const API = "https://apigw.test";

export const config: Config = {
  appUrl: "https://brief.test",
  apiUrl: API,
  issuer: ISSUER,
  clientId: "client-1",
  clientSecret: "secret-1",
  sessionSecret: "test-session-secret-with-at-least-32-chars",
  redirectUri: "https://brief.test/api/auth/callback",
  secureCookies: true,
};

export const discovery = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth2/authorize`,
  token_endpoint: `${ISSUER}/oauth2/token`,
  revocation_endpoint: `${ISSUER}/oauth2/revoke`,
};

export const identity = {
  user: { id: "user-1", name: "Ada Member", email: "ada@example.com" },
  organization: { id: "org-b", name: "Org B", slug: "org-b", role: "member" },
  team: { id: "team-1", name: "Default" },
  scopes: ["read:responses", "write:responses"],
};

export function tokens(access: string, refresh = "refresh-1") {
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: 300,
    refresh_token: refresh,
    refresh_expires_in: 604_800,
    scope: "openid profile email offline_access read:responses write:responses",
  };
}

export function model(
  id: string,
  modelType = "llm",
  supportsStructuredOutputs: boolean | null = true,
) {
  return {
    id,
    object: "model",
    created: 1_760_000_000,
    owned_by: "test",
    model_type: modelType,
    input_modalities: ["text"],
    output_modalities: ["text"],
    context_window: 128_000,
    max_image_resolution: null,
    min_image_resolution: null,
    embedding_dimension_range: null,
    parameter_count: null,
    active_parameter_count: null,
    release_date: null,
    serving_locations: null,
    developer: null,
    base_model: null,
    weights: null,
    license: null,
    languages: null,
    tts: null,
    limitations: null,
    lifecycle: { status: "active", deprecated_at: null, retires_at: null, successor: null },
    capabilities: {
      supports_temperature: true,
      supports_top_p: true,
      supports_reasoning: false,
      supports_reasoning_effort: false,
      supports_structured_outputs: supportsStructuredOutputs,
    },
    alias: null,
  };
}

type Part = { type: "output_text"; text: string } | { type: "refusal"; refusal: string };

export function responseBody(parts: Part[], status = "completed") {
  return {
    id: "resp-1",
    object: "response",
    created_at: 1_760_000_000,
    completed_at: 1_760_000_001,
    status,
    error: null,
    incomplete_details: null,
    background: false,
    instructions: null,
    max_output_tokens: 2000,
    max_tool_calls: null,
    metadata: {},
    model: "openai:gpt-4.1-mini",
    output: [
      {
        type: "message",
        id: "msg-1",
        role: "assistant",
        status: "completed",
        content: parts.map((part) =>
          part.type === "output_text" ? { ...part, annotations: [] } : part,
        ),
      },
    ],
    parallel_tool_calls: true,
    previous_response_id: null,
    store: false,
    text: { format: { type: "json_schema", name: "brief", schema: {}, strict: true } },
    tool_choice: "auto",
    tools: [],
    truncation: "disabled",
    usage: {
      input_tokens: 10,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 10,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 20,
    },
    user: null,
  };
}

type Handler = (request: Request) => Response | Promise<Response>;

/** A fetch that answers from `routes`, keyed "METHOD url-without-query", and records every request. */
export function fakeFetch(routes: Record<string, Handler>) {
  const calls: Request[] = [];
  const fetcher: Fetcher = async (input, init) => {
    const request = new Request(input, init);
    calls.push(request.clone());
    const url = new URL(request.url);
    const handler = routes[`${request.method} ${url.origin}${url.pathname}`];
    if (!handler) throw new Error(`Unexpected ${request.method} ${request.url}`);
    return handler(request);
  };
  return { fetcher, calls };
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export const json = (body: Json, status = 200) => Response.json(body, { status });

export const oauthRoutes = {
  [`GET ${ISSUER}/.well-known/openid-configuration`]: () => json(discovery),
};

/** The cookies a response sets, as a request Cookie header; cleared cookies are dropped. */
export function cookieHeader(response: NextResponse, previous = ""): string {
  const jar = new Map(
    previous
      .split("; ")
      .filter(Boolean)
      .map((pair) => {
        const index = pair.indexOf("=");
        return [pair.slice(0, index), pair.slice(index + 1)] as const;
      }),
  );
  for (const cookie of response.cookies.getAll()) {
    if (cookie.maxAge === 0) jar.delete(cookie.name);
    else jar.set(cookie.name, cookie.value);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

export function appRequest(
  path: string,
  init: {
    method?: string;
    cookie?: string;
    origin?: string;
    session?: string;
    body?: string;
    form?: Record<string, string>;
  } = {},
) {
  const headers = new Headers();
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.session) headers.set("x-brief-session", init.session);
  if (init.origin) headers.set("origin", init.origin);
  if (init.body) headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, config.appUrl), {
    method: init.method ?? "GET",
    headers,
    body: init.form ? new URLSearchParams(init.form) : init.body,
  });
}
