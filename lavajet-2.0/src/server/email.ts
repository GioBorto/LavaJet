export interface BookingEmailDetails {
  bookingId: string;
  bookingCode: string;
  customerName: string;
  recipientEmail: string;
  serviceName: string;
  scheduledAt: Date | null;
  addressLine: string;
  postalCode: string | null;
  city: string | null;
  totalCents: number;
  afterPhotoUrl?: string | null;
}

export interface EmailResult {
  ok: boolean;
  providerMessageId?: string;
  errorCode?: "NOT_CONFIGURED" | "PROVIDER_ERROR" | "NETWORK_ERROR";
  retryable?: boolean;
}

export interface EmailDependencies {
  getEnv: (name: string) => string | undefined;
  fetchImpl: typeof fetch;
  sleep: (milliseconds: number) => Promise<void>;
}

const runtimeGlobal = globalThis as typeof globalThis & {
  window?: unknown;
  process?: { env?: Record<string, string | undefined> };
};
if (runtimeGlobal.window !== undefined) {
  throw new Error("lib/email is server-only");
}

function getEnv(name: string): string | undefined {
  return runtimeGlobal.process?.env?.[name];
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
    return url.protocol === "https:" && !url.username && !url.password
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

const scheduleFormat = new Intl.DateTimeFormat("it-CH", {
  timeZone: "Europe/Zurich",
  weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
});

function renderEmail(details: BookingEmailDetails, kind: "created" | "done"): string {
  const photoUrl = kind === "done" ? safePhotoUrl(details.afterPhotoUrl) : undefined;
  const afterPhoto = photoUrl
    ? `<p><img src="${escapeHtml(photoUrl)}" alt="Serviço concluído" width="560" style="max-width:100%;height:auto;"></p>`
    : "";
  const date = details.scheduledAt
    ? escapeHtml(scheduleFormat.format(details.scheduledAt))
    : "Da concordare";
  const total = escapeHtml((details.totalCents / 100).toFixed(2));
  return `<!doctype html>
<html lang="it"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8fafc;font-family:Arial,sans-serif;color:#0f172a">
  <main style="max-width:600px;margin:0 auto;padding:24px">
    <h1 style="color:#0284c7">${kind === "done" ? "Servizio completato" : "Prenotazione LavaJet confermata"}</h1>
    <p>Ciao ${escapeHtml(details.customerName)},</p>
    <p>${kind === "done" ? "Il tuo lavaggio è stato completato." : "Abbiamo ricevuto la tua prenotazione."}</p>
    <p>Codice: ${escapeHtml(details.bookingCode)}</p>
    <p>Servizio: ${escapeHtml(details.serviceName)}</p>
    <p>Data e ora: ${date}</p>
    <p>Indirizzo: ${escapeHtml(details.addressLine)}${details.postalCode ? `, ${escapeHtml(details.postalCode)}` : ""}${details.city ? ` ${escapeHtml(details.city)}` : ""}</p>
    <p>Totale: CHF ${total}</p>
    ${afterPhoto}
  </main>
</body></html>`;
}

async function sendEmail(
  details: BookingEmailDetails,
  kind: "created" | "done",
  idempotencyKey: string,
  dependencies: EmailDependencies,
): Promise<EmailResult> {
  const apiKey = dependencies.getEnv("RESEND_API_KEY");
  const fromEmail = dependencies.getEnv("RESEND_FROM_EMAIL");
  if (!apiKey || !fromEmail) {
    return { ok: false, errorCode: "NOT_CONFIGURED" };
  }

  const subject = kind === "done"
    ? `LavaJet: servizio ${details.bookingCode} completato`
    : `LavaJet: prenotazione ${details.bookingCode} ricevuta`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await dependencies.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [details.recipientEmail],
          subject,
          html: renderEmail(details, kind),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { ok: false, errorCode: "NETWORK_ERROR", retryable: true };
    }

    if (response.ok) {
      try {
        const result: unknown = await response.json();
        const id = typeof result === "object" && result !== null
          ? (result as Record<string, unknown>).id
          : undefined;
        return {
          ok: true,
          ...(typeof id === "string" ? { providerMessageId: id } : {}),
        };
      } catch {
        return { ok: true };
      }
    }

    if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
      await dependencies.sleep(250);
      continue;
    }
    return {
      ok: false,
      errorCode: "PROVIDER_ERROR",
      retryable: response.status === 429 || response.status >= 500,
    };
  }

  return { ok: false, errorCode: "PROVIDER_ERROR", retryable: true };
}

const defaultDependencies: EmailDependencies = {
  getEnv,
  fetchImpl: fetch,
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

export function renderBookingCreatedEmail(details: BookingEmailDetails): string {
  return renderEmail(details, "created");
}

export function renderBookingDoneEmail(details: BookingEmailDetails): string {
  return renderEmail(details, "done");
}

export function sendBookingCreatedEmail(
  details: BookingEmailDetails,
  dependencies: EmailDependencies = defaultDependencies,
): Promise<EmailResult> {
  return sendEmail(details, "created", `${details.bookingId}:BOOKING_CREATED`, dependencies);
}

export function sendBookingDoneEmail(
  details: BookingEmailDetails,
  dependencies: EmailDependencies = defaultDependencies,
): Promise<EmailResult> {
  return sendEmail(details, "done", `${details.bookingId}:BOOKING_DONE`, dependencies);
}
