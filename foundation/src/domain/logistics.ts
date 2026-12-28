export interface TimeWindow {
  startsAt: Date;
  endsAt: Date;
}

export type WashWorkflow = "MOBILE_WASH" | "PICKUP_WASH_RETURN";

export interface LogisticsConfiguration {
  maxRadiusKm: number;
}

export const DEFAULT_LOGISTICS_CONFIGURATION: Readonly<LogisticsConfiguration> = Object.freeze({
  maxRadiusKm: 25,
});

export type RoadDistanceRequest =
  | {
      workflow: "MOBILE_WASH";
      outboundRoadDistanceKm: number;
      returnRoadDistanceKm?: number;
    }
  | {
      workflow: "PICKUP_WASH_RETURN";
      outboundRoadDistanceKm: number;
      returnRoadDistanceKm: number;
    };

export interface ExistingOperatorBooking extends TimeWindow {
  status?: "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
}

function isValidTimeWindow(window: TimeWindow): boolean {
  return Number.isFinite(window.startsAt.getTime())
    && Number.isFinite(window.endsAt.getTime())
    && window.startsAt < window.endsAt;
}

export function isWithinConfiguredRoadRadius(
  roadDistanceKm: number,
  maxRadiusKm: number = DEFAULT_LOGISTICS_CONFIGURATION.maxRadiusKm,
): boolean {
  return Number.isFinite(roadDistanceKm)
    && Number.isFinite(maxRadiusKm)
    && roadDistanceKm >= 0
    && maxRadiusKm >= 0
    && roadDistanceKm <= maxRadiusKm;
}

export function isRoadDistanceEligible(
  request: RoadDistanceRequest,
  configuration: LogisticsConfiguration = DEFAULT_LOGISTICS_CONFIGURATION,
): boolean {
  if (!isWithinConfiguredRoadRadius(request.outboundRoadDistanceKm, configuration.maxRadiusKm)) {
    return false;
  }

  if (request.workflow === "MOBILE_WASH") {
    return request.returnRoadDistanceKm === undefined
      || isWithinConfiguredRoadRadius(request.returnRoadDistanceKm, configuration.maxRadiusKm);
  }

  return isWithinConfiguredRoadRadius(request.returnRoadDistanceKm, configuration.maxRadiusKm);
}

export function hasSingleOperatorScheduleConflict(
  candidate: TimeWindow,
  existingBookings: readonly ExistingOperatorBooking[],
): boolean {
  if (!isValidTimeWindow(candidate)) {
    return true;
  }

  return existingBookings.some((booking) => {
    if (booking.status === "CANCELLED" || booking.status === "COMPLETED") {
      return false;
    }
    if (!isValidTimeWindow(booking)) {
      return true;
    }
    return candidate.startsAt < booking.endsAt && candidate.endsAt > booking.startsAt;
  });
}

export function isSingleOperatorAvailable(
  candidate: TimeWindow,
  existingBookings: readonly ExistingOperatorBooking[],
): boolean {
  return !hasSingleOperatorScheduleConflict(candidate, existingBookings);
}

export function isSingleOperatorBookingEligible(
  request: RoadDistanceRequest,
  operatorWindow: TimeWindow,
  existingBookings: readonly ExistingOperatorBooking[],
  configuration: LogisticsConfiguration = DEFAULT_LOGISTICS_CONFIGURATION,
): boolean {
  return isRoadDistanceEligible(request, configuration)
    && isSingleOperatorAvailable(operatorWindow, existingBookings);
}
