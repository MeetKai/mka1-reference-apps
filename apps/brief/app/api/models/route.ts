import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { models } from "@/lib/handlers";

export const POST = (request: NextRequest) => models(request, defaultDeps());
