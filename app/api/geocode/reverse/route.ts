import { z } from "zod";
import { createServerGeocoder, reverseGeocodeCoordinates } from "../../../../lib/geocoding";
import { getGeoConfiguration } from "../../../../lib/geo";

const coordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strict();

export async function POST(request: Request): Promise<Response> {
  let coordinates: z.infer<typeof coordinatesSchema>;
  try {
    coordinates = coordinatesSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_coordinates" }, { status: 400 });
  }

  try {
    const address = await reverseGeocodeCoordinates(
      coordinates,
      createServerGeocoder(),
      getGeoConfiguration().providerTimeoutMs,
    );
    return Response.json({ address });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "NOT_FOUND") {
      return Response.json({ error: "address_not_found" }, { status: 422 });
    }
    console.error("Reverse geocoding failed");
    return Response.json({ error: "reverse_geocoding_unavailable" }, { status: 503 });
  }
}
