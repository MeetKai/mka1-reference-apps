import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { summarize } from "@/lib/handlers";

// A long text on a slow model can take most of a minute; 60 s fits every Vercel plan.
export const maxDuration = 60;

export const POST = (request: NextRequest) => summarize(request, defaultDeps());
