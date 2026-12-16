import { cookies } from "next/headers";
import { ConfigError, loadConfig, type Config } from "@/lib/config";
import { NOTICES, isNotice, type Notice } from "@/lib/notices";
import { SESSION_COOKIE, Session, readCookie } from "@/lib/session";
import { Workspace } from "./workspace";

type Props = { searchParams: Promise<{ notice?: string | string[] }> };

export default async function Home({ searchParams }: Props) {
  // Read first: it makes this page dynamic even when configuration is missing at build time.
  const jar = await cookies();
  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) return <SignIn problem={error.message} />;
    throw error;
  }
  // Only decrypts the cookie. Token refresh happens in the API routes, which can write cookies.
  const session = readCookie(jar, SESSION_COOKIE, Session, config);
  if (session) {
    return (
      <Workspace
        sessionId={session.id}
        user={session.user}
        organization={session.organization}
        team={session.team}
      />
    );
  }
  const { notice } = await searchParams;
  return <SignIn notice={isNotice(notice) ? notice : undefined} />;
}

function SignIn({ notice, problem }: { notice?: Notice; problem?: string }) {
  const message = problem ?? (notice ? NOTICES[notice] : undefined);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Brief</h1>
        <p className="mt-2 text-stone-600">
          Paste meeting notes or a document. Get a short summary and the action items in it.
        </p>
      </div>
      {message && (
        <p
          role="status"
          className={
            notice === "signed_out"
              ? "rounded-lg border border-stone-200 bg-white p-4 text-sm text-stone-700"
              : "rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          }
        >
          {message}
        </p>
      )}
      {!problem && (
        <form action="/api/auth/login" method="post">
          <button
            type="submit"
            className="w-full rounded-lg bg-stone-900 px-4 py-3 font-medium text-white hover:bg-stone-700"
          >
            Sign in with MKA1
          </button>
        </form>
      )}
      <p className="text-xs text-stone-500">
        Brief uses the models your MKA1 organization has enabled. Requests are billed to your
        organization.
      </p>
    </main>
  );
}
