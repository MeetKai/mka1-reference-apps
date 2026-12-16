import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { callback } from "@/lib/handlers";

export const GET = (request: NextRequest) => callback(request, defaultDeps());
