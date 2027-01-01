/** Without this, a method that a route does not handle would fall through to the page renderer. */
export function methodNotAllowed(): Response {
  return Response.json({ error: "method_not_allowed" }, { status: 405 });
}
