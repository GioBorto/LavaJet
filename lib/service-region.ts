/**
 * LavaJet is based in Melide and serves the whole canton of Ticino. The geocoder names the canton of
 * each address; when it does not, only the distance limit decides.
 */
export function isOutsideServiceRegion(address: Record<string, unknown>): boolean {
  const canton = address["ISO3166-2-lvl4"];
  if (typeof canton === "string" && canton) return canton !== "CH-TI";
  const country = address.country_code;
  if (typeof country === "string" && country && country !== "ch") return true;
  const state = address.state;
  return typeof state === "string" && state !== "" && !/ticino|tessin/i.test(state);
}
