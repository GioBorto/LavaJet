import { secureCompare } from "./secure-compare";

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export function authorizeBookingOperator(request: Request): Response | null {
  const configuredSecret = serverEnv("BOOKING_API_SECRET");
  if (!configuredSecret) {
    return Response.json({ error: "server_not_configured" }, { status: 500 });
  }

  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!supplied || !secureCompare(supplied, configuredSecret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return null;
}
