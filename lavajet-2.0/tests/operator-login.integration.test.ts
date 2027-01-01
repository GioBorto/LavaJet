import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Opt-in, like the booking flow: needs a disposable, migrated database.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const email = "login-test@example.com";
const password = "a-long-test-password";

describe.skipIf(!testDatabaseUrl)("washer login", () => {
  let auth: typeof import("../src/lib/auth")["auth"];
  let prisma: typeof import("../src/db")["prisma"];
  let bookings: typeof import("../src/server/api/bookings");
  const list = (headers: Record<string, string> = {}) =>
    bookings.GET(new Request("http://localhost/api/bookings?page=1&pageSize=1", { headers }));
  const post = (path: string, body: unknown) => auth.handler(new Request(`http://localhost:3120/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3120" },
    body: JSON.stringify(body),
  }));

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: testDatabaseUrl,
      BETTER_AUTH_SECRET: "integration-auth-secret-0123456789-0123456789",
      BETTER_AUTH_URL: "http://localhost:3120",
      BOOKING_API_SECRET: "integration-operator-secret",
    });
    const { betterAuth } = await import("better-auth");
    const module = await import("../src/lib/auth");
    auth = module.auth;
    ({ prisma } = await import("../src/db"));
    bookings = await import("../src/server/api/bookings");
    await prisma.user.deleteMany({ where: { email } });
    const setup = betterAuth({
      ...module.authOptions,
      emailAndPassword: { enabled: true, autoSignIn: false },
    });
    await setup.api.signUpEmail({ body: { email, password, name: "Lavador" } });
  });

  afterAll(async () => {
    await prisma?.user.deleteMany({ where: { email } });
    await prisma?.$disconnect();
  });

  it("does not let visitors create an account", async () => {
    const response = await post("sign-up/email", { email: "visitor@example.com", password, name: "Visitor" });
    expect(response.status).toBe(400);
    expect(await prisma.user.count({ where: { email: "visitor@example.com" } })).toBe(0);
  });

  it("opens the private routes with the session cookie only", async () => {
    expect((await list()).status).toBe(401);
    expect((await list({ cookie: "better-auth.session_token=forged.value" })).status).toBe(401);
    expect((await post("sign-in/email", { email, password: "wrong-password-123" })).status).toBe(401);

    const signedIn = await post("sign-in/email", { email, password });
    expect(signedIn.status).toBe(200);
    const cookies = signedIn.headers.getSetCookie();
    expect(cookies.join()).toMatch(/HttpOnly/i);
    expect(cookies.join()).toMatch(/SameSite=Lax/i);
    expect((await list({ cookie: cookies.map((item) => item.split(";")[0]).join("; ") })).status).toBe(200);
  });

  it("still accepts the shared secret for scheduled jobs", async () => {
    expect((await list({ authorization: "Bearer integration-operator-secret" })).status).toBe(200);
    expect((await list({ authorization: "Bearer wrong" })).status).toBe(401);
  });
});
