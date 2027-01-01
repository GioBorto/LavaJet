import type { Coordinates } from "./geo";
import { isOutsideServiceRegion } from "./service-region";

/** Nominatim refuses requests that do not identify the application. */
export const GEOCODER_HEADERS = {
  Accept: "application/json",
  "User-Agent": "LavaJetDev/1.0 (contato@lavajet.ch)",
} as const;

export interface AddressToGeocode {
  addressLine: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
}

export interface GeocoderProvider {
  geocode(address: AddressToGeocode, signal: AbortSignal): Promise<Coordinates | null>;
  search?(query: string, signal: AbortSignal): Promise<AddressSearchResult[]>;
  reverse?(coordinates: Coordinates, signal: AbortSignal): Promise<ReverseGeocodedAddress | null>;
}

export interface AddressSearchResult extends ReverseGeocodedAddress {
  label: string;
  lat: number;
  lng: number;
}

export interface ReverseGeocodedAddress {
  addressLine: string;
  postalCode?: string;
  city?: string;
}

export class GeocodingError extends Error {
  constructor(readonly code: "NOT_CONFIGURED" | "NOT_FOUND" | "OUT_OF_REGION" | "PROVIDER_ERROR") {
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

  private endpointUrl(action: "search" | "reverse"): URL {
    const url = new URL(this.endpoint);
    const basePath = url.pathname.replace(/\/(?:search|reverse)\/?$/, "").replace(/\/$/, "");
    url.pathname = `${basePath}/${action}`;
    return url;
  }

  async geocode(address: AddressToGeocode, signal: AbortSignal): Promise<Coordinates | null> {
    const url = this.endpointUrl("search");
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
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "1");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: GEOCODER_HEADERS,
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
    const found = (first as Record<string, unknown>).address;
    if (typeof found === "object" && found !== null && isOutsideServiceRegion(found as Record<string, unknown>)) {
      throw new GeocodingError("OUT_OF_REGION");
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
    const url = this.endpointUrl("reverse");
    url.searchParams.set("lat", String(coordinates.lat));
    url.searchParams.set("lon", String(coordinates.lng));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: GEOCODER_HEADERS,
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
    if (isOutsideServiceRegion(address)) throw new GeocodingError("OUT_OF_REGION");
    return formatAddressResult(record, address);
  }

  async search(query: string, signal: AbortSignal): Promise<AddressSearchResult[]> {
    const url = this.endpointUrl("search");
    url.searchParams.set("q", query);
    url.searchParams.set("countrycodes", "ch");
    url.searchParams.set("viewbox", "8.38,46.64,9.17,45.81");
    url.searchParams.set("bounded", "0");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "5");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: GEOCODER_HEADERS,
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
    if (!Array.isArray(payload)) throw new GeocodingError("PROVIDER_ERROR");

    return payload.flatMap((item): AddressSearchResult[] => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
      const record = item as Record<string, unknown>;
      const address = typeof record.address === "object" && record.address !== null
        ? record.address as Record<string, unknown>
        : {};
      if (address.country_code !== "ch" || isOutsideServiceRegion(address)) return [];
      const formatted = formatAddressResult(record, address);
      const lat = Number(record.lat);
      const lng = Number(record.lon);
      if (
        !formatted
        || !Number.isFinite(lat)
        || lat < -90
        || lat > 90
        || !Number.isFinite(lng)
        || lng < -180
        || lng > 180
      ) {
        return [];
      }
      return [{ ...formatted, label: formatted.addressLine, lat, lng }];
    });
  }
}

function formatAddressResult(
  record: Record<string, unknown>,
  address: Record<string, unknown>,
): ReverseGeocodedAddress | null {
  const text = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = address[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const road = text("road", "pedestrian", "residential", "footway", "path", "name");
  const houseNumber = text("house_number");
  const addressLine = [road, houseNumber].filter(Boolean).join(" ")
    || (typeof record.name === "string" && record.name.trim().length >= 4 ? record.name.trim() : "")
    || (typeof record.display_name === "string" ? record.display_name.trim() : "");
  if (!addressLine) return null;
  const city = text("city", "town", "village", "municipality", "hamlet");
  return {
    addressLine,
    ...(text("postcode") ? { postalCode: text("postcode") } : {}),
    ...(city ? { city } : {}),
  };
}

export function createServerGeocoder(
  fetchImpl: typeof fetch = fetch,
  readEnv: (name: string) => string | undefined = serverEnv,
): GeocoderProvider {
  const endpoint = readEnv("GEOCODER_URL") || "https://nominatim.openstreetmap.org";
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

export async function searchAddressSuggestions(
  query: string,
  provider: GeocoderProvider,
  timeoutMs = 5_000,
): Promise<AddressSearchResult[]> {
  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 3 || !provider.search) {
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
    const results = await Promise.race([
      provider.search(normalizedQuery, controller.signal),
      timedOut,
    ]);
    return results.slice(0, 5);
  } catch (error) {
    if (error instanceof GeocodingError) throw error;
    throw new GeocodingError("PROVIDER_ERROR");
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}
