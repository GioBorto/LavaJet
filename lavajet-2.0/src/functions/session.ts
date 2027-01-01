import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { auth } from "../lib/auth";

/** Only for navigation. Every private API route checks the session again by itself. */
export const isSignedIn = createServerFn({ method: "GET" }).handler(async () => {
  return Boolean(await auth.api.getSession({ headers: getRequestHeaders() }));
});
