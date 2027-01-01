import { createHmac } from "node:crypto";
import { secureCompare } from "./secure-compare";

export interface SignedPlaceFields {
  street: string;
  postcode: string;
  city: string;
  lat: number;
  lng: number;
}

function signingSecret(): string {
  const secret = process.env.BOOKING_RATE_LIMIT_HMAC_SECRET ?? "";
  if (secret.length < 32) {
    throw new RangeError("BOOKING_RATE_LIMIT_HMAC_SECRET must have at least 32 characters");
  }
  return secret;
}

/** Binds an address to the coordinates the geocoder returned for it, so neither can be swapped. */
export function signPlace(place: SignedPlaceFields): string {
  const payload = JSON.stringify([
    "lavajet-place-v1",
    place.street.trim(),
    place.postcode.trim(),
    place.city.trim(),
    place.lat,
    place.lng,
  ]);
  return createHmac("sha256", signingSecret()).update(payload, "utf8").digest("hex");
}

export function isPlaceSignatureValid(place: SignedPlaceFields, signature: string): boolean {
  return secureCompare(signature, signPlace(place));
}
