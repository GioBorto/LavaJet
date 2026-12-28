export interface Coordinates {
  lat: number;
  lng: number;
}

export interface GeoConfiguration {
  base: Coordinates;
  roadFactor: number;
  maxServiceRadiusKm: number;
  providerTimeoutMs: number;
}

export interface RouteProvider {
  getRoadDistanceKm(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ): Promise<number>;
}

export type WashWorkflow = "MOBILE_WASH" | "PICKUP_WASH_RETURN";

export interface WorkflowRoadDistance {
  workflow: WashWorkflow;
  serviceDistanceKm: number;
  totalRoadDistanceKm: number;
}

export type GeoErrorCode = "INVALID_COORDINATES" | "OUT_OF_SERVICE_AREA";

export class GeoError extends Error {
  constructor(readonly code: GeoErrorCode, message: string) {
    super(message);
    this.name = "GeoError";
  }
}

function serverEnv(name: string): string | undefined {
  if (typeof globalThis === "undefined") return undefined;
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export function getGeoConfiguration(
  readEnv: (name: string) => string | undefined = serverEnv,
): GeoConfiguration {
  const numberFromEnv = (name: string, fallback: number): number => {
    const raw = readEnv(name);
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    base: {
      lat: numberFromEnv("MELIDE_BASE_LAT", 45.953),
      lng: numberFromEnv("MELIDE_BASE_LNG", 8.957),
    },
    roadFactor: numberFromEnv("ROAD_DISTANCE_FACTOR", 1.35),
    maxServiceRadiusKm: numberFromEnv("MAX_SERVICE_RADIUS_KM", 25),
    providerTimeoutMs: numberFromEnv("ROUTE_PROVIDER_TIMEOUT_MS", 3_000),
  };
}

function validateCoordinates(point: Coordinates): boolean {
  return Number.isFinite(point.lat)
    && Number.isFinite(point.lng)
    && point.lat >= -90
    && point.lat <= 90
    && point.lng >= -180
    && point.lng <= 180;
}

export function haversineDistanceKm(origin: Coordinates, destination: Coordinates): number {
  if (!validateCoordinates(origin) || !validateCoordinates(destination)) {
    throw new GeoError("INVALID_COORDINATES", "Coordinates are invalid");
  }
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(destination.lat - origin.lat);
  const longitudeDelta = radians(destination.lng - origin.lng);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(origin.lat))
    * Math.cos(radians(destination.lat))
    * Math.sin(longitudeDelta / 2) ** 2;
  const boundedHaversine = Math.min(1, Math.max(0, haversine));
  return 6_371
    * 2
    * Math.atan2(Math.sqrt(boundedHaversine), Math.sqrt(1 - boundedHaversine));
}

function validDistance(distance: number): boolean {
  return Number.isFinite(distance) && distance >= 0;
}

function validateGeoConfiguration(configuration: GeoConfiguration): void {
  if (
    !Number.isFinite(configuration.maxServiceRadiusKm)
    || configuration.maxServiceRadiusKm < 0
    || !Number.isFinite(configuration.providerTimeoutMs)
    || configuration.providerTimeoutMs <= 0
  ) {
    throw new RangeError("Geo configuration is invalid");
  }
  if (!Number.isFinite(configuration.roadFactor) || configuration.roadFactor < 1) {
    throw new RangeError("ROAD_DISTANCE_FACTOR must be a finite number of at least 1");
  }
}

async function routeDistanceOrFallback(
  origin: Coordinates,
  destination: Coordinates,
  configuration: GeoConfiguration,
  provider?: RouteProvider,
): Promise<number> {
  validateGeoConfiguration(configuration);
  if (!validateCoordinates(origin) || !validateCoordinates(destination)) {
    throw new GeoError("INVALID_COORDINATES", "Coordinates are invalid");
  }
  if (provider) {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error("Route provider timeout"));
        }, configuration.providerTimeoutMs);
      });
      const providerDistance = await Promise.race([
        provider.getRoadDistanceKm(origin, destination, controller.signal),
        timeout,
      ]);
      if (validDistance(providerDistance)) return providerDistance;
    } catch {
      // A failed route lookup falls back to the deterministic local estimate.
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }
  return haversineDistanceKm(origin, destination) * configuration.roadFactor;
}

export async function calculateWorkflowRoadDistance(
  request: {
    workflow: WashWorkflow;
    serviceLocation: Coordinates;
    externalWashLocation?: Coordinates;
  },
  options: {
    configuration?: GeoConfiguration;
    provider?: RouteProvider;
    origin?: Coordinates;
  } = {},
): Promise<WorkflowRoadDistance> {
  const configuration = options.configuration ?? getGeoConfiguration();
  const origin = options.origin ?? configuration.base;
  const serviceDistanceKm = await routeDistanceOrFallback(
    origin,
    request.serviceLocation,
    configuration,
    options.provider,
  );
  if (serviceDistanceKm > configuration.maxServiceRadiusKm) {
    throw new GeoError(
      "OUT_OF_SERVICE_AREA",
      `Road distance ${serviceDistanceKm.toFixed(2)} km exceeds the configured service radius`,
    );
  }

  if (request.workflow === "MOBILE_WASH") {
    return {
      workflow: request.workflow,
      serviceDistanceKm,
      totalRoadDistanceKm: serviceDistanceKm,
    };
  }
  if (!request.externalWashLocation) {
    throw new GeoError("INVALID_COORDINATES", "Pickup workflow requires an external wash location");
  }

  const pickupToWashKm = await routeDistanceOrFallback(
    request.serviceLocation,
    request.externalWashLocation,
    configuration,
    options.provider,
  );
  const washToCustomerKm = await routeDistanceOrFallback(
    request.externalWashLocation,
    request.serviceLocation,
    configuration,
    options.provider,
  );
  return {
    workflow: request.workflow,
    serviceDistanceKm,
    totalRoadDistanceKm: serviceDistanceKm + pickupToWashKm + washToCustomerKm,
  };
}

export async function calculateEligibleRoadDistance(
  destination: Coordinates,
  options: {
    configuration?: GeoConfiguration;
    provider?: RouteProvider;
    origin?: Coordinates;
  } = {},
): Promise<number> {
  const configuration = options.configuration ?? getGeoConfiguration();
  const origin = options.origin ?? configuration.base;
  validateGeoConfiguration(configuration);

  return (await calculateWorkflowRoadDistance({
    workflow: "MOBILE_WASH",
    serviceLocation: destination,
  }, options)).serviceDistanceKm;
}
