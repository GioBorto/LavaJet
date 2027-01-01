import type { Prisma, WashWorkflow } from "../generated/prisma/client";

export const BUSINESS_TIME_ZONE = "Europe/Zurich";
const MINUTE = 60_000;
const DAY = 86_400_000;

export interface ScheduleConfiguration {
  /** 0 = Sunday … 6 = Saturday */
  openDays: ReadonlySet<number>;
  closedDates: ReadonlySet<string>;
  openMinute: number;
  closeMinute: number;
  stepMinutes: number;
  bufferMinutes: number;
  pickupExtraMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  /** How long an unconfirmed booking keeps its slot. */
  holdMinutes: number;
}

/** Half-open interval in epoch milliseconds, buffer included. */
export interface BusyInterval {
  start: number;
  end: number;
}

export interface AvailableDay {
  date: string;
  slots: string[];
}

export class ScheduleConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScheduleConfigurationError";
  }
}

type Environment = Record<string, string | undefined>;

function integer(environment: Environment, name: string, fallback: number, min: number, max: number): number {
  const raw = environment[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ScheduleConfigurationError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function minuteOfDay(environment: Environment, name: string, fallback: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(environment[name]?.trim() || fallback);
  if (!match) throw new ScheduleConfigurationError(`${name} must use the HH:MM format`);
  return Number(match[1]) * 60 + Number(match[2]);
}

function list(environment: Environment, name: string, fallback: string): string[] {
  return (environment[name]?.trim() || fallback).split(",").map((item) => item.trim()).filter(Boolean);
}

export function getScheduleConfiguration(environment: Environment = process.env): ScheduleConfiguration {
  const days = list(environment, "BOOKING_OPEN_DAYS", "1,2,3,4,5,6");
  if (!days.length || days.some((day) => !/^[0-6]$/.test(day))) {
    throw new ScheduleConfigurationError("BOOKING_OPEN_DAYS must list days from 0 (Sunday) to 6 (Saturday)");
  }
  const closedDates = list(environment, "BOOKING_CLOSED_DATES", "");
  if (closedDates.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
    throw new ScheduleConfigurationError("BOOKING_CLOSED_DATES must use the YYYY-MM-DD format");
  }
  const openMinute = minuteOfDay(environment, "BOOKING_OPEN_TIME", "08:00");
  const closeMinute = minuteOfDay(environment, "BOOKING_CLOSE_TIME", "18:00");
  if (closeMinute <= openMinute) {
    throw new ScheduleConfigurationError("BOOKING_CLOSE_TIME must be after BOOKING_OPEN_TIME");
  }
  return {
    openDays: new Set(days.map(Number)),
    closedDates: new Set(closedDates),
    openMinute,
    closeMinute,
    stepMinutes: integer(environment, "BOOKING_SLOT_STEP_MIN", 30, 5, 240),
    bufferMinutes: integer(environment, "BOOKING_BUFFER_MIN", 30, 0, 240),
    pickupExtraMinutes: integer(environment, "BOOKING_PICKUP_EXTRA_MIN", 60, 0, 480),
    minNoticeMinutes: integer(environment, "BOOKING_MIN_NOTICE_HOURS", 2, 0, 168) * 60,
    maxDaysAhead: integer(environment, "BOOKING_MAX_DAYS_AHEAD", 14, 1, 90),
    holdMinutes: 15,
  };
}

const zonedParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function zoneOffset(timestamp: number): number {
  const part = Object.fromEntries(zonedParts.formatToParts(timestamp).map(({ type, value }) => [type, Number(value)]));
  const local = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  return local - Math.floor(timestamp / 1_000) * 1_000;
}

export function businessDate(timestamp: number): string {
  return new Date(timestamp + zoneOffset(timestamp)).toISOString().slice(0, 10);
}

/** Converts a wall-clock minute in Zurich to a timestamp, also across daylight saving changes. */
export function businessTime(date: string, minute: number): number {
  const wallClock = Date.parse(`${date}T00:00:00Z`) + minute * MINUTE;
  return wallClock - zoneOffset(wallClock - zoneOffset(wallClock));
}

export function serviceMinutes(
  durationMin: number,
  workflow: WashWorkflow,
  configuration: ScheduleConfiguration,
): number {
  return durationMin + (workflow === "PICKUP_WASH_RETURN" ? configuration.pickupExtraMinutes : 0);
}

export function busyInterval(start: number, minutes: number, configuration: ScheduleConfiguration): BusyInterval {
  return { start, end: start + (minutes + configuration.bufferMinutes) * MINUTE };
}

export function overlaps(first: BusyInterval, second: BusyInterval): boolean {
  return first.start < second.end && second.start < first.end;
}

export function listAvailableDays(
  minutes: number,
  busy: readonly BusyInterval[],
  configuration: ScheduleConfiguration,
  now: number,
): AvailableDay[] {
  const today = Date.parse(`${businessDate(now)}T00:00:00Z`);
  const earliest = now + configuration.minNoticeMinutes * MINUTE;
  const days: AvailableDay[] = [];
  for (let offset = 0; offset <= configuration.maxDaysAhead; offset += 1) {
    const day = new Date(today + offset * DAY);
    const date = day.toISOString().slice(0, 10);
    if (!configuration.openDays.has(day.getUTCDay()) || configuration.closedDates.has(date)) continue;
    const slots: string[] = [];
    for (
      let minute = configuration.openMinute;
      minute + minutes <= configuration.closeMinute;
      minute += configuration.stepMinutes
    ) {
      const start = businessTime(date, minute);
      const candidate = busyInterval(start, minutes, configuration);
      if (start >= earliest && !busy.some((interval) => overlaps(interval, candidate))) {
        slots.push(new Date(start).toISOString());
      }
    }
    if (slots.length) days.push({ date, slots });
  }
  return days;
}

/** The washer may book or move a wash without the notice asked of customers. */
export function operatorConfiguration(configuration: ScheduleConfiguration): ScheduleConfiguration {
  return { ...configuration, minNoticeMinutes: 0 };
}

/** The dates on offer, each with whether the weekly hours and fixed closures leave it open. */
export function listCalendarDays(
  configuration: ScheduleConfiguration,
  now: number,
): Array<{ date: string; open: boolean }> {
  const today = Date.parse(`${businessDate(now)}T00:00:00Z`);
  return Array.from({ length: configuration.maxDaysAhead + 1 }, (_, offset) => {
    const day = new Date(today + offset * DAY);
    const date = day.toISOString().slice(0, 10);
    return { date, open: configuration.openDays.has(day.getUTCDay()) && !configuration.closedDates.has(date) };
  });
}

/**
 * Times closed by the washer, plus bookings that hold their time: confirmed ones,
 * ones in progress, and recent unconfirmed ones.
 */
export async function findBusyIntervals(
  database: Pick<Prisma.TransactionClient, "booking" | "scheduleBlock">,
  configuration: ScheduleConfiguration,
  now: number,
  ignoredBookingId?: string,
): Promise<BusyInterval[]> {
  const bookings = await database.booking.findMany({
    where: {
      ...(ignoredBookingId ? { id: { not: ignoredBookingId } } : {}),
      status: { notIn: ["done", "cancelled"] },
      scheduledAt: { gte: new Date(now - DAY) },
      OR: [
        { status: { not: "pending" } },
        { paymentMode: { not: null } },
        { createdAt: { gte: new Date(now - configuration.holdMinutes * MINUTE) } },
      ],
    },
    select: { scheduledAt: true, workflow: true, package: { select: { durationMin: true } } },
  });
  const blocks = await database.scheduleBlock.findMany({
    where: { endsAt: { gt: new Date(now) } },
    select: { startsAt: true, endsAt: true },
  });
  const closed = blocks.map(({ startsAt, endsAt }) => ({ start: startsAt.getTime(), end: endsAt.getTime() }));
  return closed.concat(bookings.flatMap((booking) => booking.scheduledAt
    ? [busyInterval(
        booking.scheduledAt.getTime(),
        serviceMinutes(booking.package.durationMin, booking.workflow, configuration),
        configuration,
      )]
    : []));
}

/** Serializes every decision about slots until the surrounding transaction ends. */
export async function lockSchedule(transaction: Pick<Prisma.TransactionClient, "$executeRaw">): Promise<void> {
  await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lavajet.schedule'))`;
}
