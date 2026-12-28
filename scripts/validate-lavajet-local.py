#!/usr/bin/env python3
"""Static, dependency-free checks for the local LavaJet foundation."""

from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
edge_function = (ROOT / "supabase/functions/notify-booking-done/index.ts").read_text()
logistics = (ROOT / "foundation/src/domain/logistics.ts").read_text()
custody = (ROOT / "foundation/src/domain/custody.ts").read_text()
schema = (ROOT / "prisma/schema.prisma").read_text()
migration = (ROOT / "prisma/migrations/0001_init/migration.sql").read_text()
realtime_migration = (ROOT / "prisma/migrations/0002_bookings_realtime/migration.sql").read_text()
confirmation_migration = (ROOT / "prisma/migrations/0003_booking_confirmation_key/migration.sql").read_text()
seed = (ROOT / "prisma/seed.ts").read_text()
geo = (ROOT / "lib/geo.ts").read_text()
pricing = (ROOT / "lib/pricing.ts").read_text()
booking_state = (ROOT / "lib/booking-state.ts").read_text()
email = (ROOT / "lib/email.ts").read_text()
delivery = (ROOT / "lib/notification-delivery.ts").read_text()
webhook = (ROOT / "app/api/webhooks/supabase-bookings/route.ts").read_text()
create_route = (ROOT / "app/api/bookings/route.ts").read_text()
status_route = (ROOT / "app/api/bookings/[id]/status/route.ts").read_text()
payment_route = (ROOT / "app/api/bookings/[id]/payment/route.ts").read_text()
checkout_client = (ROOT / "app/checkout-client.tsx").read_text()
layout = (ROOT / "app/layout.tsx").read_text()
i18n = (ROOT / "lib/i18n.ts").read_text()
test_suite = (ROOT / "tests/stage2.test.ts").read_text()
env_example = (ROOT / ".env.example").read_text()

expected_models = (
    "Customer",
    "Vehicle",
    "ServicePackage",
    "Booking",
    "BookingStatusHistory",
    "NotificationLog",
)
model_names = set(re.findall(r"^model\s+(\w+)\s*\{", schema, re.M))

checks = {
    "Prisma schema includes all six requested models": set(expected_models) <= model_names,
    "Prisma SQL migration has booking and idempotency indexes": (
        'CREATE INDEX "bookings_status_scheduled_at_idx" ON "bookings"("status", "scheduled_at")'
        in migration
        and 'CREATE UNIQUE INDEX "notification_logs_idempotency_key_key"'
        in migration
    ),
    "Prisma seed is idempotent, active, and priced in CHF cents": (
        seed.count(".upsert(") == 3
        and "active: true" in seed
        and "example.invalid" in seed
        and "basePriceCents: 5_900" in seed
        and "basePriceCents: 9_900" in seed
        and "basePriceCents: 14_900" in seed
    ),
    "geo uses Melide fallback, configurable radius, and route fallback": (
        "45.953" in geo
        and "8.957" in geo
        and "MAX_SERVICE_RADIUS_KM" in geo
        and "OUT_OF_SERVICE_AREA" in geo
        and "Promise.race" in geo
        and "PICKUP_WASH_RETURN" in geo
    ),
    "booking API uses selected coordinates and geocodes fallback addresses server-side": (
        "createServerGeocoder()" in create_route
        and "resolveAddressCoordinates" in create_route
        and "if (input.selectedPlace)" in create_route
        and "input.lat != null && input.lng != null" in create_route
        and "input.selectedPlace.lat" in create_route
        and "const serviceAddressLine = input.selectedPlace?.street ?? input.addressLine" in create_route
        and "serviceLocation: serviceCoordinates" in create_route
        and "calculateWorkflowRoadDistance" in create_route
    ),
    "geocoder provider enforces HTTPS and has timeout": (
        "interface GeocoderProvider" in (ROOT / "lib/geocoding.ts").read_text()
        and 'url.protocol !== "https:"' in (ROOT / "lib/geocoding.ts").read_text()
        and "Promise.race" in (ROOT / "lib/geocoding.ts").read_text()
        and "countryCode: \"CH\"" in create_route
    ),
    "booking POST uses configurable persistent rate limiting": (
        "consumeBookingRateLimit" in create_route
        and "BOOKING_RATE_LIMIT_MAX" in (ROOT / "lib/rate-limit.ts").read_text()
        and "createHmac" in (ROOT / "lib/rate-limit.ts").read_text()
        and 'INSERT INTO "rate_limit_buckets"' in (ROOT / "lib/rate-limit.ts").read_text()
        and "rate_limit_buckets" in schema
        and "rate_limit_buckets" in migration
    ),
    "stale notification logs can be authenticated and reconciled": (
        "authorizeBookingOperator" in (ROOT / "app/api/notifications/reconcile/route.ts").read_text()
        and "STALE_PENDING_RECONCILIATION" in (ROOT / "app/api/notifications/reconcile/route.ts").read_text()
        and "deliverBookingNotification" in (ROOT / "app/api/notifications/reconcile/route.ts").read_text()
    ),
    "server pricing uses configured cent-based travel bands": (
        "basePriceCents" in pricing
        and "travelFeeCents" in pricing
        and "totalCents" in pricing
        and "travelBands" in create_route
        and "input.price" not in create_route
    ),
    "pricing configuration errors are explicit and fail closed": (
        "export function parseTravelBands" in pricing
        and "TRAVEL_BANDS_FEES_CENTS must be configured" in pricing
        and "pricing_configuration_missing" in create_route
        and "TRAVEL_BANDS_FEES_CENTS" in env_example
        and "parseTravelBands(\"5,10,25\", \"\", 25)" in test_suite
    ),
    "booking state is strict and requires after photo": (
        'pending: ["on_the_way", "cancelled"]' in booking_state
        and 'inspection: ["done", "cancelled"]' in booking_state
        and "AFTER_PHOTO_REQUIRED" in booking_state
    ),
    "email templates escape interpolated fields and use server-side Resend": (
        "server-only" in email
        and 'Authorization: `Bearer ${apiKey}`' in email
        and "escapeHtml(details.customerName)" in email
        and "escapeHtml(details.serviceName)" in email
        and "const total = escapeHtml(" in email
        and "escapeHtml(photoUrl)" in email
        and "AbortSignal.timeout" in email
    ),
    "booking creation and status routes transact with history/logs": (
        "prisma.$transaction" in create_route
        and "bookingStatusHistory.create" in create_route
        and "notificationLog.create" in create_route
        and "validateBookingTransition" in status_route
        and "bookingStatusHistory.create" in status_route
    ),
    "booking confirmation is idempotent and revalidates the persisted quote": (
        '"Idempotency-Key"' in payment_route
        and "confirmationKey: idempotencyKey" in payment_route
        and "getConfirmationDisposition" in payment_route
        and "assertPersistedQuoteMatches" in payment_route
        and "confirmationKey String?              @unique" in schema
        and '"confirmation_key" TEXT' in confirmation_migration
        and 'CREATE UNIQUE INDEX "bookings_confirmation_key_key"' in confirmation_migration
        and "bookingConfirmationSchema" in payment_route
        and "totalCents: 1" in test_suite
        and "idempotencyKeyConflict" not in payment_route
        and "idempotent: true" in payment_route
        and "assertPersistedQuoteMatches" in (ROOT / "lib/booking-confirmation.ts").read_text()
    ),
    "Italian is the initial locale and all supported locales are selectable": (
        '<html lang="it">' in layout
        and 'useState<Locale>("it")' in checkout_client
        and "document.documentElement.lang = locale" in checkout_client
        and all(f'"{locale}"' in i18n for locale in ("it", "de", "fr", "en"))
        and "resolveLocale(undefined)).toBe" in test_suite
        and 'translate("fr", "continue")' in test_suite
    ),
    "webhook uses timing-safe auth and handles both event types": (
        "secureWebhookSecretEqual" in webhook
        and "timingSafeEqual" in (ROOT / "lib/webhook-auth.ts").read_text()
        and "BookingEventType.BOOKING_CREATED" in webhook
        and "BookingEventType.BOOKING_DONE" in webhook
        and "deliverBookingNotification" in webhook
    ),
    "notification logs reserve unique event keys before provider send": (
        "idempotencyKey" in delivery
        and "NotificationStatus.PENDING" in delivery
        and "NotificationStatus.SENT" in delivery
        and "NotificationStatus.FAILED" in delivery
    ),
    "Vitest suite covers requested stage-two areas": all(
        label in test_suite
        for label in (
            "configurable radius",
            "server-provided package amount",
            "booking transitions",
            "escapes all email fields",
            "constant-time webhook secret",
            "deduplicates notification logs",
        )
    ),
    "Vitest suite covers geocoder and rate-limit behavior": all(
        label in test_suite
        for label in (
            "geocodes the submitted Melide address",
            "rejects unresolved addresses",
            "bounded configurable rate limits",
        )
    ),
    "checkout uses active server packages and submits a server-priced booking": (
        "where: { active: true }" in (ROOT / "app/page.tsx").read_text()
        and 'fetch("/api/bookings"' in (ROOT / "app/checkout-client.tsx").read_text()
        and "customerName" in (ROOT / "app/checkout-client.tsx").read_text()
        and "customerEmail: email || null" in (ROOT / "app/checkout-client.tsx").read_text()
        and "booking.quote.totalCents" in (ROOT / "app/checkout-client.tsx").read_text()
        and "RESEND_API_KEY" not in (ROOT / "app/checkout-client.tsx").read_text()
        and "process.env" not in (ROOT / "app/checkout-client.tsx").read_text()
    ),
    "checkout supports reverse geocoding and safe mock payment selection": (
        "navigator.geolocation.getCurrentPosition" in (ROOT / "app/checkout-client.tsx").read_text()
        and 'fetch("/api/geocode/reverse"' in (ROOT / "app/checkout-client.tsx").read_text()
        and "setStreet(streetAddress)" in (ROOT / "app/checkout-client.tsx").read_text()
        and "setSelectedPlace({" in (ROOT / "app/checkout-client.tsx").read_text()
        and "coordinates.lat.toFixed" not in (ROOT / "app/checkout-client.tsx").read_text()
        and "providerConnected: false" in (ROOT / "app/api/bookings/[id]/payment/route.ts").read_text()
        and "PAY_ON_SITE" in (ROOT / "lib/booking-confirmation.ts").read_text()
    ),
    "checkout selects workflow cards and uses backend package prices": (
        all(
            label in i18n if label in ("lightCar", "dirtyCar") else label in checkout_client
            for label in (
                "lightCar",
                "dirtyCar",
                "quickPackages.mobile.basePriceCents",
                "quickPackages.pickup.basePriceCents",
                'workflow,',
            )
        )
        and "basePriceCents" in (ROOT / "app/page.tsx").read_text()
        and "geoConfiguration.base" in create_route
    ),
    "checkout has server-side Swiss address autocomplete": (
        (ROOT / "app/api/geocode/search/route.ts").is_file()
        and "export async function GET" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and "searchParams.get(\"q\")" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and "LavaJetDev/1.0 (contato@lavajet.ch)" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and "street: street || record.display_name.trim()" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and "postcode:" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and "city: city?.trim()" in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and 'countrycodes", "ch"' in (ROOT / "app/api/geocode/search/route.ts").read_text()
        and 'fetch(`/api/geocode/search?q=${encodeURIComponent(query)}`' in (ROOT / "app/checkout-client.tsx").read_text()
        and "setSelectedPlace({" in (ROOT / "app/checkout-client.tsx").read_text()
        and "setSelectedPlace(null)" in (ROOT / "app/checkout-client.tsx").read_text()
        and 'htmlFor="street">{t("streetNumber")}' in (ROOT / "app/checkout-client.tsx").read_text()
        and 'htmlFor="postcode">{t("postalCode")}' in (ROOT / "app/checkout-client.tsx").read_text()
        and 'htmlFor="city">{t("city")}' in (ROOT / "app/checkout-client.tsx").read_text()
        and "street: suggestion.street" in (ROOT / "app/checkout-client.tsx").read_text()
        and "postcode: suggestion.postcode" in (ROOT / "app/checkout-client.tsx").read_text()
        and "disabled={!selectedPlace || busy}" in (ROOT / "app/checkout-client.tsx").read_text()
        and "300);" in (ROOT / "app/checkout-client.tsx").read_text()
    ),
    "checkout form states for street, postal code, city and suggestions are declared": all(
        declaration in checkout_client
        for declaration in (
            'const [street, setStreet] = useState("");',
            'const [postcode, setPostcode] = useState("");',
            'const [city, setCity] = useState("");',
            "const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(null);",
            "const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);",
            'const [suggestionStatus, setSuggestionStatus] = useState("");',
        )
    ) and "setPostalCode(" not in checkout_client,
    "booking accepts selected address and coordinates without geocoder lookup": (
        "selectedPlace: z.object({" in create_route
        and "serviceCoordinates = {" in create_route
        and "lat: input.selectedPlace.lat" in create_route
        and "const serviceAddressLine = input.selectedPlace?.street ?? input.addressLine" in create_route
        and "postalCode: input.selectedPlace?.postcode" in create_route
    ),
    "lavador uses authenticated same-origin booking APIs and maps Prisma fields": (
        "fetch('/api/bookings?page=1&pageSize=100'" in (ROOT / "lavador.html").read_text()
        and "Authorization: `Bearer ${operatorSecret}`" in (ROOT / "lavador.html").read_text()
        and "result.items || []" in (ROOT / "lavador.html").read_text()
        and "customer_name: customer?.name" in (ROOT / "lavador.html").read_text()
        and "record.totalCents ?? record.total_cents" in (ROOT / "lavador.html").read_text()
        and "record.addressLine || record.address_line" in (ROOT / "lavador.html").read_text()
        and "record.vehicleDescription || record.vehicle_description" in (ROOT / "lavador.html").read_text()
        and "on_the_way" in (ROOT / "lavador.html").read_text()
        and "function canAdvanceStatus(current, next)" in (ROOT / "lavador.html").read_text()
        and "if (!booking.after_photo_url)" in (ROOT / "lavador.html").read_text()
        and "fetch(`/api/bookings/${encodeURIComponent(id)}/status`" in (ROOT / "lavador.html").read_text()
        and "fetch(`/api/bookings/${encodeURIComponent(bookingId)}/photos`" in (ROOT / "lavador.html").read_text()
        and ".from('bookings')" not in (ROOT / "lavador.html").read_text()
        and "postgres_changes" not in (ROOT / "lavador.html").read_text()
    ),
    "bookings are included in Supabase Realtime when available": (
        "supabase_realtime" in realtime_migration
        and "ALTER PUBLICATION supabase_realtime ADD TABLE public.bookings" in realtime_migration
    ),
    "checkout has three steps and responsive mobile styling": (
        all(
            label in i18n
            for label in ("serviceAndLocation", "stepEmail", "stepPayment", "skipForNow")
        )
        and "@media (max-width: 390px)" in (ROOT / "app/globals.css").read_text()
        and '"next":' in (ROOT / "package.json").read_text()
    ),
    "environment example contains only placeholders/config": all(
        key in env_example
        for key in (
            "DATABASE_URL=",
            "DIRECT_URL=",
            "RESEND_API_KEY=",
            "RESEND_FROM_EMAIL=",
            "DATABASE_WEBHOOK_SECRET=",
            "MELIDE_BASE_LAT=",
            "MELIDE_BASE_LNG=",
            "MAX_SERVICE_RADIUS_KM=25",
            "GEOCODER_URL=",
            "BOOKING_RATE_LIMIT_MAX=10",
            "BOOKING_RATE_LIMIT_WINDOW_SECONDS=600",
            "BOOKING_RATE_LIMIT_HMAC_SECRET=",
        )
    ),
    "webhook accepts only POST": 'request.method !== "POST"' in edge_function,
    "webhook authenticates shared secret": (
        'dependencies.getEnv("DATABASE_WEBHOOK_SECRET")' in edge_function
        and 'request.headers.get("x-webhook-secret")' in edge_function
    ),
    "notification requires completed booking and valid email": (
        'record.status === "done"' in edge_function
        and "customer_email" in edge_function
        and r"/^[^\s@]+@[^\s@]+\.[^\s@]+$/" in edge_function
    ),
    "Resend idempotency key uses booking identity": (
        '"Idempotency-Key": `booking-done/${payload.record.booking_id}`' in edge_function
    ),
    "all interpolated HTML text and URLs are escaped": all(
        f"escapeHtml({field})" in edge_function
        for field in ("name", "vehicle", "service", "record.total_price", "url")
    ) and "escapeHtml(extras)" in edge_function,
    "photo URLs are HTTPS-only": (
        'url.protocol !== "https:"' in edge_function
        and 'photoHtml("Antes", record.before_photo_url)' in edge_function
        and 'photoHtml("Depois", record.after_photo_url)' in edge_function
    ),
    "safe client errors do not expose provider details": (
        '{ error: "invalid_payload" }' in edge_function
        and '{ error: "unauthorized" }' in edge_function
        and '{ error: "email_service_not_configured" }' in edge_function
        and "response.text()" not in edge_function
        and "console.error(error)" not in edge_function
    ),
    "logistics uses configurable radius and both workflows": (
        "maxRadiusKm" in logistics
        and "MOBILE_WASH" in logistics
        and "PICKUP_WASH_RETURN" in logistics
        and "isSingleOperatorAvailable(operatorWindow, existingBookings)" in logistics
        and len(re.findall(r"\b25\b", logistics)) == 1
    ),
    "custody includes issues, cancellation, and required audit persistence": (
        '"ISSUE_REPORTED"' in custody
        and '"CANCELLED"' in custody
        and "persistTransition: PersistCustodyTransition" in custody
        and "await persistTransition({ workflow, from, to, ...audit })" in custody
    ),
}

for label, passed in checks.items():
    print(f'{"PASS" if passed else "FAIL"}: {label}')

if not all(checks.values()):
    raise SystemExit(1)
