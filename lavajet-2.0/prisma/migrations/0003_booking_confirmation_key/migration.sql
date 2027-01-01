ALTER TABLE "bookings"
ADD COLUMN "confirmation_key" TEXT;

CREATE UNIQUE INDEX "bookings_confirmation_key_key"
ON "bookings"("confirmation_key");
