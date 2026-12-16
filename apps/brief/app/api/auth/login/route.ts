import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { login } from "@/lib/handlers";

export const POST = (request: NextRequest) => login(request, defaultDeps());
