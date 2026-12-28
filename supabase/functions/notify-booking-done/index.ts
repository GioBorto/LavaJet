type BookingRecord = {
  booking_id: string;
  status: "done";
  customer_email: string;
  customer_name?: string | null;
  vehicle?: string | null;
  service_name?: string | null;
  extras?: string | null;
  total_price?: string | number | null;
  before_photo_url?: string | null;
  after_photo_url?: string | null;
};

type BookingDonePayload = {
  type?: string;
  table?: string;
  record: BookingRecord;
  old_record?: { status?: string } | null;
};

type HandlerDependencies = {
  getEnv: (name: string) => string | undefined;
  fetchImpl: typeof fetch;
};

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]);
}

function safePhotoUrl(value: string | null | undefined): string | undefined {
  if (!value?.trim()) return undefined;

  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function photoHtml(label: string, value: string | null | undefined): string {
  const url = safePhotoUrl(value);
  if (!url) return "";
  const safeUrl = escapeHtml(url);
  return `<p>${label}: <a href="${safeUrl}"><img src="${safeUrl}" alt="${label}" width="240"></a></p>`;
}

export function renderNotificationHtml(record: BookingRecord): string {
  const name = record.customer_name?.trim() || "Cliente LavaJet";
  const vehicle = record.vehicle?.trim() || "veículo";
  const service = record.service_name?.trim() || "serviço";
  const extras = record.extras?.trim();
  const total = record.total_price == null ? "" : escapeHtml(record.total_price);

  return `
    <div>
      <h1>Serviço concluído</h1>
      <p>Olá, ${escapeHtml(name)}! Seu serviço LavaJet foi concluído.</p>
      <p>Veículo: ${escapeHtml(vehicle)}</p>
      <p>Serviço: ${escapeHtml(service)}</p>
      ${extras ? `<p>Adicionais: ${escapeHtml(extras)}</p>` : ""}
      ${total ? `<p>Total: CHF ${total}</p>` : ""}
      ${photoHtml("Antes", record.before_photo_url)}
      ${photoHtml("Depois", record.after_photo_url)}
    </div>`;
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

export function isBookingDonePayload(value: unknown): value is BookingDonePayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const payload = value as Record<string, unknown>;
  if (
    (payload.type !== undefined && payload.type !== "UPDATE")
    || (payload.table !== undefined && payload.table !== "bookings")
    || (payload.old_record !== undefined
      && payload.old_record !== null
      && (typeof payload.old_record !== "object" || Array.isArray(payload.old_record)))
    || typeof payload.record !== "object"
    || payload.record === null
    || Array.isArray(payload.record)
  ) {
    return false;
  }

  const record = payload.record as Record<string, unknown>;
  const validTotal = record.total_price === undefined
    || record.total_price === null
    || (typeof record.total_price === "string" && record.total_price.length <= 100)
    || (typeof record.total_price === "number" && Number.isFinite(record.total_price));

  return typeof record.booking_id === "string"
    && /^[A-Za-z0-9_-]{1,128}$/.test(record.booking_id)
    && record.status === "done"
    && typeof record.customer_email === "string"
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.customer_email)
    && isOptionalText(record.customer_name)
    && isOptionalText(record.vehicle)
    && isOptionalText(record.service_name)
    && isOptionalText(record.extras)
    && isOptionalText(record.before_photo_url)
    && isOptionalText(record.after_photo_url)
    && validTotal;
}

export async function handleRequest(
  request: Request,
  dependencies: HandlerDependencies,
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const webhookSecret = dependencies.getEnv("DATABASE_WEBHOOK_SECRET");
  if (!webhookSecret) {
    console.error("Webhook authentication is not configured");
    return jsonResponse({ error: "webhook_not_configured" }, 500);
  }
  if (request.headers.get("x-webhook-secret") !== webhookSecret) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  if (!isBookingDonePayload(payload)) {
    return jsonResponse({ error: "invalid_payload" }, 400);
  }
  if (payload.old_record?.status === "done") {
    return jsonResponse({ skipped: "already_done" }, 200);
  }

  const apiKey = dependencies.getEnv("RESEND_API_KEY");
  const fromEmail = dependencies.getEnv("RESEND_FROM_EMAIL");
  if (!apiKey || !fromEmail) {
    console.error("Email notification configuration is incomplete");
    return jsonResponse({ error: "email_service_not_configured" }, 500);
  }

  const customerName = payload.record.customer_name?.trim() || "Cliente LavaJet";
  try {
    const response = await dependencies.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `booking-done/${payload.record.booking_id}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [payload.record.customer_email],
        subject: `Seu serviço LavaJet foi concluído, ${customerName.replace(/[\r\n]/g, " ")}`,
        html: renderNotificationHtml(payload.record),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      console.error(`Resend rejected the email request (${response.status})`);
      return jsonResponse({ error: "email_delivery_failed" }, 502);
    }
  } catch {
    console.error("Resend request failed");
    return jsonResponse({ error: "email_delivery_failed" }, 502);
  }

  return jsonResponse({ sent: true }, 200);
}

if (import.meta.main) {
  Deno.serve((request) => handleRequest(request, {
    getEnv: (name) => Deno.env.get(name),
    fetchImpl: fetch,
  }));
}
