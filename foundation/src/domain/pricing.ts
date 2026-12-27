export type VehicleSize = "SMALL" | "MEDIUM" | "LARGE" | "EXTRA_LARGE";

export interface PricingConfiguration {
  vehicleSurchargesCents: Record<VehicleSize, number>;
  outboundRatePerKmCents: number;
  returnRatePerKmCents: number;
}

export interface PriceableAddOn {
  unitPriceCents: number;
  quantity: number;
}

export type PriceDiscount =
  | { type: "PERCENTAGE"; basisPoints: number }
  | { type: "FIXED_AMOUNT"; amountCents: number };

export interface PriceQuoteInput {
  cleaningPriceCents: number;
  vehicleSize: VehicleSize;
  addOns: readonly PriceableAddOn[];
  outboundDistanceKm: number;
  returnDistanceKm: number;
  discounts: readonly PriceDiscount[];
}

export interface PriceQuote {
  cleaningCents: number;
  vehicleSurchargeCents: number;
  addOnsCents: number;
  outboundLogisticsCents: number;
  returnLogisticsCents: number;
  discountableSubtotalCents: number;
  discountCents: number;
  subtotalCents: number;
  totalCents: number;
  currency: "CHF";
}

function assertNonNegativeSafeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer`);
  }
}

function assertDistance(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${field} must be a finite non-negative number`);
  }
}

function calculateTravelCost(distanceKm: number, ratePerKmCents: number): number {
  assertDistance(distanceKm, "distanceKm");
  assertNonNegativeSafeInteger(ratePerKmCents, "ratePerKmCents");
  const amount = Math.round(distanceKm * ratePerKmCents);
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError("Travel amount exceeds the safe integer range");
  }
  return amount;
}

function calculateDiscount(
  discount: PriceDiscount,
  remainingDiscountableCents: number,
): number {
  if (discount.type === "PERCENTAGE") {
    if (!Number.isSafeInteger(discount.basisPoints) || discount.basisPoints < 0 || discount.basisPoints > 10_000) {
      throw new RangeError("discount.basisPoints must be between 0 and 10000");
    }
    return Math.min(
      remainingDiscountableCents,
      Math.round((remainingDiscountableCents * discount.basisPoints) / 10_000),
    );
  }

  assertNonNegativeSafeInteger(discount.amountCents, "discount.amountCents");
  return Math.min(remainingDiscountableCents, discount.amountCents);
}

export function calculatePrice(
  input: PriceQuoteInput,
  configuration: PricingConfiguration,
): PriceQuote {
  assertNonNegativeSafeInteger(input.cleaningPriceCents, "cleaningPriceCents");
  const vehicleSurchargeCents = configuration.vehicleSurchargesCents[input.vehicleSize];
  assertNonNegativeSafeInteger(vehicleSurchargeCents, "vehicleSurchargeCents");
  assertNonNegativeSafeInteger(configuration.outboundRatePerKmCents, "outboundRatePerKmCents");
  assertNonNegativeSafeInteger(configuration.returnRatePerKmCents, "returnRatePerKmCents");

  const addOnsCents = input.addOns.reduce((total, addOn) => {
    assertNonNegativeSafeInteger(addOn.unitPriceCents, "addOn.unitPriceCents");
    if (!Number.isSafeInteger(addOn.quantity) || addOn.quantity < 0) {
      throw new RangeError("addOn.quantity must be a non-negative safe integer");
    }
    const lineAmount = addOn.unitPriceCents * addOn.quantity;
    const nextTotal = total + lineAmount;
    if (!Number.isSafeInteger(lineAmount) || !Number.isSafeInteger(nextTotal)) {
      throw new RangeError("Add-on amount exceeds the safe integer range");
    }
    return nextTotal;
  }, 0);

  const outboundLogisticsCents = calculateTravelCost(
    input.outboundDistanceKm,
    configuration.outboundRatePerKmCents,
  );
  const returnLogisticsCents = calculateTravelCost(
    input.returnDistanceKm,
    configuration.returnRatePerKmCents,
  );
  const discountableSubtotalCents = [
    input.cleaningPriceCents,
    vehicleSurchargeCents,
    addOnsCents,
  ].reduce((total, amount) => total + amount, 0);
  if (!Number.isSafeInteger(discountableSubtotalCents)) {
    throw new RangeError("Discountable subtotal exceeds the safe integer range");
  }

  let remainingDiscountableCents = discountableSubtotalCents;
  const discountCents = input.discounts.reduce((totalDiscount, discount) => {
    const amount = calculateDiscount(discount, remainingDiscountableCents);
    remainingDiscountableCents -= amount;
    return totalDiscount + amount;
  }, 0);
  const subtotalCents = discountableSubtotalCents
    + outboundLogisticsCents
    + returnLogisticsCents;
  const totalCents = subtotalCents - discountCents;

  if (
    !Number.isSafeInteger(discountCents)
    || !Number.isSafeInteger(subtotalCents)
    || !Number.isSafeInteger(totalCents)
  ) {
    throw new RangeError("Price quote exceeds the safe integer range");
  }

  return {
    cleaningCents: input.cleaningPriceCents,
    vehicleSurchargeCents,
    addOnsCents,
    outboundLogisticsCents,
    returnLogisticsCents,
    discountableSubtotalCents,
    discountCents,
    subtotalCents,
    totalCents,
    currency: "CHF",
  };
}
