import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { models } from "@/lib/handlers";

export const GET = (request: NextRequest) => models(request, defaultDeps());
