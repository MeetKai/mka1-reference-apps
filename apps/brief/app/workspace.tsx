"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { z } from "zod";
import {
  BriefBody,
  ErrorBody,
  MAX_TEXT_LENGTH,
  MIN_TEXT_LENGTH,
  ModelsBody,
  SESSION_HEADER,
  SIGN_IN_AGAIN,
  type Brief,
} from "@/lib/contract";

type Props = {
  sessionId: string;
  user: { name: string; email: string };
  organization: { name: string };
  team: { name: string };
};

type Models =
  | { state: "loading" }
  | { state: "ready"; ids: string[] }
  | { state: "failed"; message: string };

type ApiCall = { url: string; sessionId: string; body?: { model: string; text: string } };

/**
 * POSTs to a Brief API route as the session this page shows. Sends the person
 * to sign in again when the server ended the session, and reloads a stale tab.
 */
async function call<T>({ url, sessionId, body }: ApiCall, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", [SESSION_HEADER]: sessionId },
    body: JSON.stringify(body ?? {}),
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(payload);
    if (parsed.success) return parsed.data;
    throw new Error("Brief received an unexpected response. Try again.");
  }
  const error = ErrorBody.safeParse(payload).data?.error;
  if (error?.reason === "stale") window.location.assign("/");
  else if (error && SIGN_IN_AGAIN.has(error.reason))
    window.location.assign(`/?notice=${error.reason}`);
  throw new Error(error?.message ?? "Something went wrong. Try again.");
}

export function Workspace({ sessionId, user, organization, team }: Props) {
  const [models, setModels] = useState<Models>({ state: "loading" });
  const [model, setModel] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);

  useEffect(() => {
    call({ url: "/api/models", sessionId }, ModelsBody)
      .then(({ models: ids }) => {
        setModels({ state: "ready", ids });
        setModel((current) => current || (ids[0] ?? ""));
      })
      .catch((cause) =>
        setModels({
          state: "failed",
          message: cause instanceof Error ? cause.message : "Try again.",
        }),
      );
  }, [sessionId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await call(
        { url: "/api/summarize", sessionId, body: { model, text } },
        BriefBody,
      );
      setBrief(result.brief);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const length = text.trim().length;
  const ready =
    models.state === "ready" &&
    model !== "" &&
    length >= MIN_TEXT_LENGTH &&
    length <= MAX_TEXT_LENGTH;

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
        <h1 className="text-xl font-semibold tracking-tight">Brief</h1>
        <div className="flex items-center gap-4 text-sm">
          <div className="text-right">
            <p className="font-medium" title={user.email}>
              {user.name}
            </p>
            <p className="text-stone-500">
              {organization.name} · {team.name}
            </p>
          </div>
          <form action="/api/auth/logout" method="post">
            <input type="hidden" name="session" value={sessionId} />
            <button
              type="submit"
              className="rounded-md border border-stone-300 px-3 py-1.5 hover:bg-stone-100"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>

      <form onSubmit={submit} className="mt-6 space-y-4">
        <ModelPicker models={models} value={model} onChange={setModel} />
        <div>
          <label htmlFor="text" className="block text-sm font-medium">
            Notes or document
          </label>
          <textarea
            id="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={12}
            maxLength={MAX_TEXT_LENGTH}
            placeholder="Paste meeting notes, an email thread or a document."
            className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-3 text-sm focus:border-stone-500 focus:outline-none"
          />
          <p className="mt-1 text-right text-xs text-stone-500">
            {text.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </p>
        </div>
        <button
          type="submit"
          disabled={!ready || busy}
          className="rounded-lg bg-stone-900 px-4 py-2.5 font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:bg-stone-400"
        >
          {busy ? "Summarizing…" : "Summarize"}
        </button>
      </form>

      {error && (
        <p
          role="alert"
          className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {error}
        </p>
      )}
      {brief && <Result brief={brief} />}
    </div>
  );
}

function ModelPicker({
  models,
  value,
  onChange,
}: {
  models: Models;
  value: string;
  onChange: (model: string) => void;
}) {
  if (models.state === "loading")
    return <p className="text-sm text-stone-500">Loading your organization's models…</p>;
  if (models.state === "failed") {
    return (
      <p
        role="alert"
        className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      >
        Couldn't load models: {models.message}
      </p>
    );
  }
  if (models.ids.length === 0) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Your organization has no text models enabled. Ask an organization admin to enable one in the
        MKA1 console, then reload this page.
      </p>
    );
  }
  return (
    <div>
      <label htmlFor="model" className="block text-sm font-medium">
        Model
      </label>
      <select
        id="model"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2.5 text-sm"
      >
        {models.ids.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
    </div>
  );
}

function Result({ brief }: { brief: Brief }) {
  return (
    <section className="mt-8 space-y-6">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Summary</h2>
        <p className="mt-2 leading-relaxed whitespace-pre-line">{brief.summary}</p>
      </div>
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
          Action items
        </h2>
        {brief.actionItems.length === 0 ? (
          <p className="mt-2 text-stone-600">No action items found.</p>
        ) : (
          <ul className="mt-2 divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {brief.actionItems.map((item, index) => (
              <li key={index} className="p-3">
                <p>{item.task}</p>
                {(item.owner || item.due) && (
                  <p className="mt-1 text-sm text-stone-500">
                    {[item.owner, item.due && `due ${item.due}`].filter(Boolean).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
