export interface TravelBand {
  upToKm: number;
  feeCents: number;
}

export interface PricingConfiguration {
  travelBands: readonly TravelBand[];
}

export interface ServerPriceQuote {
  basePriceCents: number;
  travelFeeCents: number;
  totalCents: number;
}

export function calculateServerPrice(
  input: { basePriceCents: number; distanceKm: number },
  configuration: PricingConfiguration,
): ServerPriceQuote {
  if (!Number.isSafeInteger(input.basePriceCents) || input.basePriceCents < 0) {
    throw new RangeError("Package base price must be a non-negative integer in cents");
  }
  if (!Number.isFinite(input.distanceKm) || input.distanceKm < 0) {
    throw new RangeError("Road distance must be finite and non-negative");
  }

  const bands = [...configuration.travelBands].sort((a, b) => a.upToKm - b.upToKm);
  let previousLimit = 0;
  for (const band of bands) {
    if (
      !Number.isFinite(band.upToKm)
      || band.upToKm <= previousLimit
      || !Number.isSafeInteger(band.feeCents)
      || band.feeCents < 0
    ) {
      throw new RangeError("Travel bands must have increasing limits and non-negative integer fees");
    }
    previousLimit = band.upToKm;
  }

  const band = bands.find((candidate) => input.distanceKm <= candidate.upToKm);
  if (!band) {
    throw new RangeError("No configured travel band covers this distance");
  }

  const totalCents = input.basePriceCents + band.feeCents;
  if (!Number.isSafeInteger(totalCents)) {
    throw new RangeError("Price total exceeds the safe integer range");
  }
  return {
    basePriceCents: input.basePriceCents,
    travelFeeCents: band.feeCents,
    totalCents,
  };
}
