import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { PrismaClient } from "@prisma/client";

type RateLimitDatabase = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;

export interface RateLimitConfiguration {
  limit: number;
  windowSeconds: number;
  hmacSecret: string;
}

export type RateLimitResult =
  | { allowed: true; remaining: number; resetAt: Date }
  | { allowed: false; remaining: 0; resetAt: Date };

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export function getRateLimitConfiguration(
  readEnv: (name: string) => string | undefined = serverEnv,
): RateLimitConfiguration {
  const limit = Number(readEnv("BOOKING_RATE_LIMIT_MAX") ?? "10");
  const windowSeconds = Number(readEnv("BOOKING_RATE_LIMIT_WINDOW_SECONDS") ?? "600");
  const hmacSecret = readEnv("BOOKING_RATE_LIMIT_HMAC_SECRET") ?? "";
  if (
    !Number.isSafeInteger(limit)
    || limit < 1
    || limit > 10_000
    || !Number.isSafeInteger(windowSeconds)
    || windowSeconds < 1
    || windowSeconds > 86_400
    || hmacSecret.length < 32
  ) {
    throw new RangeError("Booking rate limit configuration is invalid");
  }
  return { limit, windowSeconds, hmacSecret };
}

export function getRequestClientAddress(request: Request): string | null {
  // Netlify overwrites this header, while x-real-ip could be forged by the client there.
  const netlifyIp = request.headers.get("x-nf-client-connection-ip")?.trim();
  if (netlifyIp && isIP(netlifyIp)) return netlifyIp;
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;
  const forwardedFor = request.headers.get("x-forwarded-for");
  const firstForwardedIp = forwardedFor?.split(",")[0]?.trim();
  return firstForwardedIp && isIP(firstForwardedIp) ? firstForwardedIp : null;
}

export async function consumeBookingRateLimit(
  database: RateLimitDatabase,
  clientAddress: string,
  configuration: RateLimitConfiguration = getRateLimitConfiguration(),
  now = new Date(),
): Promise<RateLimitResult> {
  if (!clientAddress.trim()) {
    throw new TypeError("Client address is required");
  }
  if (
    !Number.isSafeInteger(configuration.limit)
    || configuration.limit < 1
    || !Number.isSafeInteger(configuration.windowSeconds)
    || configuration.windowSeconds < 1
    || configuration.hmacSecret.length < 32
  ) {
    throw new RangeError("Rate limit configuration is invalid");
  }
  const digest = createHmac("sha256", configuration.hmacSecret)
    .update(clientAddress.trim(), "utf8")
    .digest("hex");
  const key = `booking:${digest}`;
  const windowMs = configuration.windowSeconds * 1_000;
  const bucket = await database.$queryRaw<Array<{
    windowStartedAt: Date;
    requestCount: number;
  }>>`
    INSERT INTO "rate_limit_buckets" ("key", "window_started_at", "request_count")
    VALUES (${key}, ${now}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "window_started_at" = CASE
        WHEN "rate_limit_buckets"."window_started_at" + (${windowMs} * INTERVAL '1 millisecond') <= ${now}
        THEN ${now}
        ELSE "rate_limit_buckets"."window_started_at"
      END,
      "request_count" = CASE
        WHEN "rate_limit_buckets"."window_started_at" + (${windowMs} * INTERVAL '1 millisecond') <= ${now}
        THEN 1
        ELSE "rate_limit_buckets"."request_count" + 1
      END
    RETURNING "window_started_at" AS "windowStartedAt", "request_count" AS "requestCount"
  `;

  const current = bucket[0];
  if (!current) throw new Error("Rate limit bucket was not returned");
  const resetAt = new Date(current.windowStartedAt.getTime() + windowMs);
  const remaining = Math.max(0, configuration.limit - current.requestCount);
  if (current.requestCount > configuration.limit) {
    return { allowed: false, remaining: 0, resetAt };
  }
  return { allowed: true, remaining, resetAt };
}

export async function pruneExpiredRateLimitBuckets(
  database: RateLimitDatabase,
  olderThan: Date,
): Promise<number> {
  return database.$executeRaw`
    DELETE FROM "rate_limit_buckets"
    WHERE "window_started_at" < ${olderThan}
  `;
}
