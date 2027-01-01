import { z } from "zod";
import { createServerGeocoder, reverseGeocodeCoordinates } from "../../../../lib/geocoding";
import { getGeoConfiguration } from "../../../../lib/geo";
import { signPlace } from "../../../../lib/place-signature";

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
    const signature = signPlace({
      street: address.addressLine,
      postcode: address.postalCode ?? "",
      city: address.city ?? "",
      ...coordinates,
    });
    return Response.json({ address, signature });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "NOT_FOUND") {
      return Response.json({ error: "address_not_found" }, { status: 422 });
    }
    if (error instanceof Error && "code" in error && error.code === "OUT_OF_REGION") {
      return Response.json({ error: "out_of_service_area" }, { status: 422 });
    }
    console.error(
      "Reverse geocoding failed:",
      error instanceof Error && "code" in error ? error.code : "unexpected",
    );
    return Response.json({ error: "reverse_geocoding_unavailable" }, { status: 503 });
  }
}
