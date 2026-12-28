import { handleRequest, renderNotificationHtml } from "./index.ts";

const testPayload = {
  type: "UPDATE",
  table: "bookings",
  record: {
    booking_id: "booking_test_001",
    status: "done",
    customer_email: "customer@example.test",
    customer_name: `<img src=x onerror="alert('xss')">`,
    vehicle: "Test vehicle",
    service_name: `<script>alert("service")</script>`,
    extras: "Interior & wax",
    total_price: `<b>99</b>`,
    before_photo_url: `https://photos.example.test/before?caption="<img>"`,
    after_photo_url: "javascript:alert(1)",
  },
  old_record: { status: "in_progress" },
} as const;

function makeRequest(
  payload: unknown,
  headers: Record<string, string> = { "x-webhook-secret": "local-test-secret" },
  method = "POST",
): Request {
  return new Request("http://localhost/notify-booking-done", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: method === "POST" ? JSON.stringify(payload) : undefined,
  });
}

function localDependencies(
  fetchImpl: typeof fetch = async () => new Response("{}", { status: 200 }),
  configured = true,
) {
  return {
    getEnv: (name: string) => {
      if (!configured) return undefined;
      const values: Record<string, string> = {
        DATABASE_WEBHOOK_SECRET: "local-test-secret",
        RESEND_API_KEY: "not-a-real-key",
        RESEND_FROM_EMAIL: "LavaJet <test@example.test>",
      };
      return values[name];
    },
    fetchImpl,
  };
}

Deno.test("requires POST, webhook secret, and valid completed booking payload", async () => {
  const method = await handleRequest(
    makeRequest(testPayload, {}, "GET"),
    localDependencies(),
  );
  const unauthorized = await handleRequest(
    makeRequest(testPayload, { "x-webhook-secret": "wrong" }),
    localDependencies(),
  );
  const invalidEmail = await handleRequest(
    makeRequest({
      ...testPayload,
      record: { ...testPayload.record, customer_email: "not-an-email" },
    }),
    localDependencies(),
  );
  const pendingBooking = await handleRequest(
    makeRequest({
      ...testPayload,
      record: { ...testPayload.record, status: "in_progress" },
    }),
    localDependencies(),
  );

  if (
    method.status !== 405
    || unauthorized.status !== 401
    || invalidEmail.status !== 400
    || pendingBooking.status !== 400
  ) {
    throw new Error("Unexpected method, authentication, or payload response status");
  }
});

Deno.test("sends only completed bookings using a stable Resend idempotency key", async () => {
  const requests: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return new Response("{}", { status: 200 });
  };
  const response = await handleRequest(
    makeRequest(testPayload),
    localDependencies(fetchImpl),
  );
  const request = requests[0];
  const sent = await request.json();

  if (
    response.status !== 200
    || requests.length !== 1
    || request.headers.get("Idempotency-Key") !== "booking-done/booking_test_001"
    || sent.to[0] !== "customer@example.test"
  ) {
    throw new Error("Completed booking was not sent with the expected idempotency key");
  }

  const html = sent.html as string;
  if (
    html.includes("<script>")
    || html.includes("<img src=x")
    || html.includes("<b>99</b>")
    || !html.includes("&lt;script&gt;")
    || !html.includes("&lt;b&gt;99&lt;/b&gt;")
    || html.includes("javascript:")
    || !html.includes("https://photos.example.test/before?")
  ) {
    throw new Error("Rendered email HTML did not safely escape content or filter photo URLs");
  }
});

Deno.test("returns safe server errors without exposing configuration values", async () => {
  const missingConfig = await handleRequest(
    makeRequest(testPayload),
    localDependencies(undefined, false),
  );
  const body = await missingConfig.text();
  if (missingConfig.status !== 500 || body.includes("not-a-real-key")) {
    throw new Error("Missing configuration did not produce a safe 500 response");
  }
});

Deno.test("ignores duplicate completion transitions without calling Resend", async () => {
  let fetchCount = 0;
  const fetchImpl: typeof fetch = async () => {
    fetchCount += 1;
    return new Response("{}", { status: 200 });
  };
  const response = await handleRequest(
    makeRequest({ ...testPayload, old_record: { status: "done" } }),
    localDependencies(fetchImpl),
  );
  if (response.status !== 200 || fetchCount !== 0) {
    throw new Error("Duplicate completion transition was not ignored");
  }
});

Deno.test("escapes every interpolated text field and photo URL in the template", () => {
  const html = renderNotificationHtml(testPayload.record);
  if (
    html.includes("<script>")
    || html.includes("<img src=x")
    || html.includes("<b>99</b>")
    || !html.includes("&lt;script&gt;")
    || !html.includes("&lt;b&gt;99&lt;/b&gt;")
    || !html.includes("&amp;")
    || html.includes("javascript:")
  ) {
    throw new Error("Email template contains unsafe unescaped content");
  }
});
