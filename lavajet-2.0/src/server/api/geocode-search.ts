import { handleAddressSearch } from "../address-search";

export async function GET(request: Request): Promise<Response> {
  return handleAddressSearch(request);
}
