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

export class PricingConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingConfigurationError";
  }
}

export function parseTravelBands(
  limitConfig: string | undefined,
  feeConfig: string | undefined,
  maxRadiusKm: number,
): TravelBand[] {
  const limitsValue = limitConfig?.trim() || String(maxRadiusKm);
  if (!feeConfig?.trim()) {
    throw new PricingConfigurationError("TRAVEL_BANDS_FEES_CENTS must be configured");
  }
  if (!Number.isFinite(maxRadiusKm) || maxRadiusKm <= 0) {
    throw new PricingConfigurationError("MAX_SERVICE_RADIUS_KM must be a positive finite number");
  }
  const parseList = (value: string): number[] => value.split(",").map((item) => {
    if (!item.trim()) {
      throw new PricingConfigurationError("Travel pricing configuration contains an empty value");
    }
    const parsed = Number(item.trim());
    if (!Number.isFinite(parsed)) {
      throw new PricingConfigurationError("Travel pricing configuration contains a non-numeric value");
    }
    return parsed;
  });
  const limits = parseList(limitsValue);
  const fees = parseList(feeConfig);
  if (limits.length !== fees.length) {
    throw new PricingConfigurationError(
      "TRAVEL_BANDS_FEES_CENTS must contain exactly one fee per TRAVEL_BANDS_KM threshold",
    );
  }
  const bands = limits.map((upToKm, index) => ({
    upToKm,
    feeCents: fees[index],
  }));
  let previousLimit = 0;
  for (const band of bands) {
    if (
      !Number.isFinite(band.upToKm)
      || band.upToKm <= previousLimit
      || !Number.isSafeInteger(band.feeCents)
      || band.feeCents < 0
    ) {
      throw new PricingConfigurationError(
        "Travel pricing bands must use increasing limits and non-negative CHF cents",
      );
    }
    previousLimit = band.upToKm;
  }
  if (bands[bands.length - 1].upToKm < maxRadiusKm) {
    throw new PricingConfigurationError(
      `The final travel band (${bands[bands.length - 1].upToKm} km) must cover MAX_SERVICE_RADIUS_KM (${maxRadiusKm} km)`,
    );
  }
  return bands;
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
