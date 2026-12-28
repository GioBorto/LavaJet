CREATE TYPE "BookingStatus" AS ENUM ('pending', 'on_the_way', 'washing', 'inspection', 'done', 'cancelled');
CREATE TYPE "BookingEventType" AS ENUM ('BOOKING_CREATED', 'BOOKING_DONE');
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');
CREATE TYPE "WashWorkflow" AS ENUM ('MOBILE_WASH', 'PICKUP_WASH_RETURN');
CREATE TYPE "PaymentMode" AS ENUM ('MOCK_CHECKOUT', 'PAY_ON_SITE');

CREATE TABLE "customers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customers_email_key" ON "customers"("email");

CREATE TABLE "vehicles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "customer_id" UUID NOT NULL,
  "plate" TEXT NOT NULL,
  "make" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "year" INTEGER,
  "vehicle_type" TEXT NOT NULL,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vehicles_plate_key" ON "vehicles"("plate");
CREATE INDEX "vehicles_customer_id_idx" ON "vehicles"("customer_id");

CREATE TABLE "service_packages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "base_price_cents" INTEGER NOT NULL,
  "duration_min" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "service_packages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "service_packages_base_price_nonnegative" CHECK ("base_price_cents" >= 0),
  CONSTRAINT "service_packages_duration_positive" CHECK ("duration_min" > 0)
);
CREATE UNIQUE INDEX "service_packages_slug_key" ON "service_packages"("slug");

CREATE TABLE "bookings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "customer_id" UUID NOT NULL,
  "vehicle_id" UUID,
  "package_id" UUID NOT NULL,
  "workflow" "WashWorkflow" NOT NULL DEFAULT 'MOBILE_WASH',
  "payment_mode" "PaymentMode",
  "status" "BookingStatus" NOT NULL DEFAULT 'pending',
  "scheduled_at" TIMESTAMPTZ(6),
  "address_line" TEXT NOT NULL,
  "postal_code" TEXT,
  "city" TEXT,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "external_wash_lat" DOUBLE PRECISION,
  "external_wash_lng" DOUBLE PRECISION,
  "distance_km" DECIMAL(8,2),
  "travel_fee_cents" INTEGER NOT NULL,
  "subtotal_cents" INTEGER NOT NULL,
  "total_cents" INTEGER NOT NULL,
  "before_photo_url" TEXT,
  "after_photo_url" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "bookings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bookings_travel_fee_nonnegative" CHECK ("travel_fee_cents" >= 0),
  CONSTRAINT "bookings_subtotal_nonnegative" CHECK ("subtotal_cents" >= 0),
  CONSTRAINT "bookings_total_nonnegative" CHECK ("total_cents" >= 0),
  CONSTRAINT "bookings_coordinates_latitude" CHECK ("lat" IS NULL OR ("lat" >= -90 AND "lat" <= 90)),
  CONSTRAINT "bookings_coordinates_longitude" CHECK ("lng" IS NULL OR ("lng" >= -180 AND "lng" <= 180))
);
CREATE UNIQUE INDEX "bookings_code_key" ON "bookings"("code");
CREATE INDEX "bookings_status_scheduled_at_idx" ON "bookings"("status", "scheduled_at");
CREATE INDEX "bookings_customer_id_scheduled_at_idx" ON "bookings"("customer_id", "scheduled_at");

CREATE TABLE "booking_status_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "from_status" "BookingStatus",
  "to_status" "BookingStatus" NOT NULL,
  "changed_by" TEXT NOT NULL,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "booking_status_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "booking_status_history_booking_id_created_at_idx" ON "booking_status_history"("booking_id", "created_at");

CREATE TABLE "notification_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "event_type" "BookingEventType" NOT NULL,
  "recipient_email" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
  "provider_message_id" TEXT,
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sent_at" TIMESTAMPTZ(6),
  CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notification_logs_idempotency_key_key" ON "notification_logs"("idempotency_key");
CREATE INDEX "notification_logs_booking_id_event_type_idx" ON "notification_logs"("booking_id", "event_type");

CREATE TABLE "rate_limit_buckets" (
  "key" TEXT NOT NULL,
  "window_started_at" TIMESTAMPTZ(6) NOT NULL,
  "request_count" INTEGER NOT NULL,
  CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "rate_limit_buckets_request_count_positive" CHECK ("request_count" > 0)
);
CREATE INDEX "rate_limit_buckets_window_started_at_idx" ON "rate_limit_buckets"("window_started_at");

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_vehicle_id_fkey"
  FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_package_id_fkey"
  FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_status_history" ADD CONSTRAINT "booking_status_history_booking_id_fkey"
  FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_booking_id_fkey"
  FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
