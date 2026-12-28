import { handleAddressSearch } from "../../../../lib/address-search";

export async function GET(request: Request): Promise<Response> {
  return handleAddressSearch(request);
}
