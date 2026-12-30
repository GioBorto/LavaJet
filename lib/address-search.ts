import { GEOCODER_HEADERS } from "./geocoding";
import { isOutsideServiceRegion } from "./service-region";
import { z } from "zod";
import { signPlace } from "./place-signature";

const querySchema = z.string().max(200);
const defaultGeocoderUrl = "https://nominatim.openstreetmap.org";
const geocoderTimeoutMs = 5_000;

interface GeocoderResult {
  id: string | number;
  label: string;
  street: string;
  postcode: string;
  city: string;
  lat: number;
  lng: number;
  signature: string;
}

interface SearchDependencies {
  fetchImpl: typeof fetch;
  geocoderUrl: string;
}

function searchEndpoint(baseUrl: string): URL {
  const base = baseUrl.trim().replace(/\/+$/, "").replace(/\/search$/, "");
  const endpoint = new URL(`${base}/search`);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
    throw new Error("Geocoder endpoint must use HTTPS");
  }
  return endpoint;
}

export async function handleAddressSearch(
  request: Request,
  dependencies: SearchDependencies = {
    fetchImpl: fetch,
    geocoderUrl: process.env.GEOCODER_URL || defaultGeocoderUrl,
  },
): Promise<Response> {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  const parsedQuery = querySchema.safeParse(query);
  if (!parsedQuery.success) {
    return Response.json({ error: "invalid_search_query" }, { status: 400 });
  }
  if (parsedQuery.data.trim().length < 3) {
    return Response.json({ results: [] });
  }

  let endpoint: URL;
  try {
    endpoint = searchEndpoint(dependencies.geocoderUrl);
  } catch {
    console.error("Address geocoder configuration is invalid");
    return Response.json({ error: "address_search_unavailable" }, { status: 503 });
  }
  endpoint.searchParams.set("format", "jsonv2");
  endpoint.searchParams.set("addressdetails", "1");
  endpoint.searchParams.set("countrycodes", "ch");
  // Prefer Ticino; results from other cantons are dropped below.
  endpoint.searchParams.set("viewbox", "8.38,46.64,9.17,45.81");
  endpoint.searchParams.set("limit", "10");
  endpoint.searchParams.set("q", parsedQuery.data.trim());

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), geocoderTimeoutMs);
  try {
    const response = await dependencies.fetchImpl(endpoint, {
      method: "GET",
      headers: GEOCODER_HEADERS,
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("Address geocoder returned an unsuccessful response");
      return Response.json({ error: "address_search_unavailable" }, { status: 503 });
    }

    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      return Response.json({ error: "address_search_unavailable" }, { status: 502 });
    }

    const results: GeocoderResult[] = payload.flatMap((item): GeocoderResult[] => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
      const record = item as Record<string, unknown>;
      const address = typeof record.address === "object" && record.address !== null
        ? record.address as Record<string, unknown>
        : {};
      if (isOutsideServiceRegion(address)) return [];
      const lat = Number(record.lat);
      const lng = Number(record.lon);
      if (
        (typeof record.place_id !== "number" && typeof record.place_id !== "string")
        || typeof record.display_name !== "string"
        || !record.display_name.trim()
        || !Number.isFinite(lat)
        || lat < -90
        || lat > 90
        || !Number.isFinite(lng)
        || lng < -180
        || lng > 180
      ) {
        return [];
      }
      const road = typeof address.road === "string" ? address.road.trim() : "";
      const houseNumber = typeof address.house_number === "string"
        ? address.house_number.trim()
        : "";
      // A village or a square has no road: its own name is what people recognise.
      const name = typeof record.name === "string" && record.name.trim().length >= 4 ? record.name.trim() : "";
      const street = [road, houseNumber].filter(Boolean).join(" ") || name;
      const city = [
        address.city,
        address.town,
        address.village,
        address.municipality,
      ].find((value): value is string => typeof value === "string" && value.trim().length > 0);
      const place = {
        street: street || record.display_name.trim(),
        postcode: typeof address.postcode === "string" ? address.postcode.trim() : "",
        city: city?.trim() ?? "",
        lat,
        lng,
      };
      return [{
        id: record.place_id,
        label: [
          place.street === place.city ? "" : place.street,
          [place.postcode, place.city].filter(Boolean).join(" "),
        ].filter(Boolean).join(", "),
        ...place,
        signature: signPlace(place),
      }];
    });
    // The map often lists one street several times, once per segment.
    const unique = results.filter((item, index) =>
      results.findIndex((other) => other.label === item.label) === index);
    return Response.json({ results: unique.slice(0, 5) });
  } catch {
    console.error("Address geocoder request failed");
    return Response.json({ error: "address_search_unavailable" }, { status: 503 });
  } finally {
    clearTimeout(timeoutId);
  }
}
