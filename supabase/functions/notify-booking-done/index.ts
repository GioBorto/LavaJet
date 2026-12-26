type BookingRecord = {
  status?: string;
  customer_email?: string | null;
  customer_name?: string | null;
  vehicle?: string | null;
  service_name?: string | null;
  extras?: string | null;
  total_price?: number | string | null;
  before_photo_url?: string | null;
  after_photo_url?: string | null;
};

type BookingWebhookPayload = {
  type?: string;
  table?: string;
  record?: BookingRecord | null;
  old_record?: BookingRecord | null;
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]);
}

function photoHtml(label: string, value: string | null | undefined): string {
  const photoUrl = value?.trim();
  if (!photoUrl) return "";

  try {
    const url = new URL(photoUrl);
    if (url.protocol !== "https:") return "";
    const safeUrl = escapeHtml(url.toString());
    return `<td style="padding:8px;vertical-align:top;"><p style="margin:0 0 8px;font-weight:600;">${label}</p><a href="${safeUrl}"><img src="${safeUrl}" alt="${label}" width="240" style="display:block;max-width:100%;height:auto;border-radius:8px;"></a></td>`;
  } catch {
    return "";
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const webhookSecret = Deno.env.get("DATABASE_WEBHOOK_SECRET");
  if (!webhookSecret) {
    console.error("DATABASE_WEBHOOK_SECRET is not configured");
    return jsonResponse({ error: "webhook_not_configured" }, 500);
  }
  if (request.headers.get("x-webhook-secret") !== webhookSecret) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  let payload: BookingWebhookPayload;
  try {
    payload = await request.json() as BookingWebhookPayload;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const record = payload.record;
  if (!record || typeof record !== "object") {
    return jsonResponse({ error: "missing_record" }, 400);
  }
  if ((payload.type && payload.type !== "UPDATE") || (payload.table && payload.table !== "bookings")) {
    return jsonResponse({ skipped: true, reason: "unsupported_event" });
  }
  if (record.status !== "done" || payload.old_record?.status === "done") {
    return jsonResponse({ skipped: true, reason: "not_newly_done" });
  }

  const customerEmail = record.customer_email?.trim();
  if (!customerEmail) {
    return jsonResponse({ skipped: true, reason: "no_email" });
  }

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    console.error("RESEND_API_KEY is not configured");
    return jsonResponse({ error: "email_service_not_configured" }, 500);
  }

  const customerName = record.customer_name?.trim() || "Cliente LavaJet";
  const vehicle = record.vehicle?.trim() || "não informado";
  const serviceName = record.service_name?.trim() || "Serviço LavaJet";
  const extras = record.extras?.trim();
  const serviceSummary = extras ? `${serviceName} + ${extras}` : serviceName;
  const total = record.total_price == null ? "" : `R$ ${escapeHtml(record.total_price)}`;
  const photos = [
    photoHtml("Antes", record.before_photo_url),
    photoHtml("Depois", record.after_photo_url),
  ].filter(Boolean).join("");
  const photoSection = photos
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:16px;"><tbody><tr>${photos}</tr></tbody></table>`
    : "";
  const html = `
    <div style="max-width:600px;margin:0 auto;padding:24px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;">
      <h1 style="margin:0 0 16px;color:#0284c7;font-size:22px;">Serviço concluído</h1>
      <p>Olá, ${escapeHtml(customerName)}! Seu serviço LavaJet foi concluído.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#f8fafc;">
        <tbody>
          <tr><td style="padding:8px;font-weight:600;">Veículo</td><td style="padding:8px;">${escapeHtml(vehicle)}</td></tr>
          <tr><td style="padding:8px;font-weight:600;">Pacote</td><td style="padding:8px;">${escapeHtml(serviceName)}</td></tr>
          <tr><td style="padding:8px;font-weight:600;">Resumo</td><td style="padding:8px;">${escapeHtml(serviceSummary)}</td></tr>
          ${total ? `<tr><td style="padding:8px;font-weight:600;">Total</td><td style="padding:8px;">${total}</td></tr>` : ""}
        </tbody>
      </table>
      ${photoSection}
      <p style="margin-top:20px;">Obrigado por escolher o LavaJet.</p>
    </div>`;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: Deno.env.get("FROM_EMAIL") || "LavaJet <onboarding@resend.dev>",
        to: [customerEmail],
        subject: `Seu serviço LavaJet foi concluído, ${customerName}`,
        html,
      }),
    });

    if (!response.ok) {
      console.error(`Resend rejected the email request (${response.status})`);
      return jsonResponse({ error: "email_delivery_failed" }, 502);
    }
  } catch (error) {
    console.error("Resend request failed", error);
    return jsonResponse({ error: "email_delivery_failed" }, 502);
  }

  return jsonResponse({ sent: true });
});
