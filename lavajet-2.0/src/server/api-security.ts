import { auth } from "../lib/auth";
import { databaseErrorReason } from "./database-error";
import { secureCompare } from "./secure-compare";

/** The washer's login, or the shared secret that scheduled jobs send. */
export async function authorizeBookingOperator(request: Request): Promise<Response | null> {
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (supplied) {
    const configuredSecret = process.env.BOOKING_API_SECRET;
    if (!configuredSecret) return Response.json({ error: "server_not_configured" }, { status: 500 });
    return secureCompare(supplied, configuredSecret) ? null : unauthorized();
  }
  if (!request.headers.has("cookie")) return unauthorized();
  try {
    return await auth.api.getSession({ headers: request.headers }) ? null : unauthorized();
  } catch (error) {
    console.error("Session lookup failed:", databaseErrorReason(error));
    return Response.json({ error: "session_unavailable" }, { status: 503 });
  }
}

function unauthorized(): Response {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}
