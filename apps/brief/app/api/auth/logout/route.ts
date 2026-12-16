import type { NextRequest } from "next/server";
import { defaultDeps } from "@/lib/deps";
import { logout } from "@/lib/handlers";

export const POST = (request: NextRequest) => logout(request, defaultDeps());
