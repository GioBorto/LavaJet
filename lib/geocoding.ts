import type { Coordinates } from "./geo";

export interface AddressToGeocode {
  addressLine: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
}

export interface GeocoderProvider {
  geocode(address: AddressToGeocode, signal: AbortSignal): Promise<Coordinates | null>;
  reverse?(coordinates: Coordinates, signal: AbortSignal): Promise<ReverseGeocodedAddress | null>;
}

export interface ReverseGeocodedAddress {
  addressLine: string;
  postalCode?: string;
  city?: string;
}

export class GeocodingError extends Error {
  constructor(readonly code: "NOT_CONFIGURED" | "NOT_FOUND" | "PROVIDER_ERROR") {
    super(code);
    this.name = "GeocodingError";
  }
}

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export class NominatimGeocoderProvider implements GeocoderProvider {
  constructor(
    private readonly endpoint: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password) {
      throw new GeocodingError("NOT_CONFIGURED");
    }
  }

  async geocode(address: AddressToGeocode, signal: AbortSignal): Promise<Coordinates | null> {
    const url = new URL(this.endpoint);
    if (address.postalCode || address.city) {
      url.searchParams.set("street", address.addressLine);
      if (address.postalCode) url.searchParams.set("postalcode", address.postalCode);
      if (address.city) url.searchParams.set("city", address.city);
      url.searchParams.set("country", address.countryCode ?? "CH");
    } else {
      url.searchParams.set("q", address.addressLine);
      url.searchParams.set("countrycodes", (address.countryCode ?? "CH").toLowerCase());
    }
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal,
      });
    } catch {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    if (!response.ok) {
      throw new GeocodingError("PROVIDER_ERROR");
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    if (!Array.isArray(payload) || payload.length === 0) return null;

    const first = payload[0];
    if (typeof first !== "object" || first === null) {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    const lat = Number((first as Record<string, unknown>).lat);
    const lng = Number((first as Record<string, unknown>).lon);
    if (
      !Number.isFinite(lat)
      || lat < -90
      || lat > 90
      || !Number.isFinite(lng)
      || lng < -180
      || lng > 180
    ) {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    return { lat, lng };
  }

  async reverse(
    coordinates: Coordinates,
    signal: AbortSignal,
  ): Promise<ReverseGeocodedAddress | null> {
    const url = new URL(this.endpoint);
    url.pathname = url.pathname.replace(/\/search\/?$/, "/reverse");
    url.searchParams.set("lat", String(coordinates.lat));
    url.searchParams.set("lon", String(coordinates.lng));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal,
      });
    } catch {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    if (!response.ok) throw new GeocodingError("PROVIDER_ERROR");

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new GeocodingError("PROVIDER_ERROR");
    }
    if (typeof payload !== "object" || payload === null) return null;

    const record = payload as Record<string, unknown>;
    const address = typeof record.address === "object" && record.address !== null
      ? record.address as Record<string, unknown>
      : {};
    const displayName = typeof record.display_name === "string"
      ? record.display_name.trim()
      : "";
    if (!displayName) return null;
    const city = [address.city, address.town, address.village, address.municipality]
      .find((value): value is string => typeof value === "string" && value.trim().length > 0);
    return {
      addressLine: displayName,
      ...(typeof address.postcode === "string" ? { postalCode: address.postcode } : {}),
      ...(city ? { city } : {}),
    };
  }
}

export function createServerGeocoder(
  fetchImpl: typeof fetch = fetch,
  readEnv: (name: string) => string | undefined = serverEnv,
): GeocoderProvider {
  const endpoint = readEnv("GEOCODER_URL");
  if (!endpoint) throw new GeocodingError("NOT_CONFIGURED");
  try {
    return new NominatimGeocoderProvider(endpoint, fetchImpl);
  } catch {
    throw new GeocodingError("NOT_CONFIGURED");
  }
}

export async function resolveAddressCoordinates(
  address: AddressToGeocode,
  provider: GeocoderProvider,
  timeoutMs = 5_000,
): Promise<Coordinates> {
  if (!address.addressLine.trim()) {
    throw new GeocodingError("NOT_FOUND");
  }
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new GeocodingError("PROVIDER_ERROR"));
      }, timeoutMs);
    });
    const coordinates = await Promise.race([
      provider.geocode(address, controller.signal),
      timedOut,
    ]);
    if (!coordinates) throw new GeocodingError("NOT_FOUND");
    return coordinates;
  } catch (error) {
    if (error instanceof GeocodingError) throw error;
    throw new GeocodingError("PROVIDER_ERROR");
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function reverseGeocodeCoordinates(
  coordinates: Coordinates,
  provider: GeocoderProvider,
  timeoutMs = 5_000,
): Promise<ReverseGeocodedAddress> {
  if (
    !Number.isFinite(coordinates.lat)
    || coordinates.lat < -90
    || coordinates.lat > 90
    || !Number.isFinite(coordinates.lng)
    || coordinates.lng < -180
    || coordinates.lng > 180
    || !provider.reverse
  ) {
    throw new GeocodingError("NOT_FOUND");
  }
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new GeocodingError("PROVIDER_ERROR"));
      }, timeoutMs);
    });
    const result = await Promise.race([
      provider.reverse(coordinates, controller.signal),
      timedOut,
    ]);
    if (!result) throw new GeocodingError("NOT_FOUND");
    return result;
  } catch (error) {
    if (error instanceof GeocodingError) throw error;
    throw new GeocodingError("PROVIDER_ERROR");
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}
