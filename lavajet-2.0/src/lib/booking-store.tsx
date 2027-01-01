import { createStoreContext, useCreateStore, useSelector, type Store } from "@tanstack/react-store";
import { useCallback, type ReactNode } from "react";
import type { Locale } from "./i18n";

export type WashWorkflow = "MOBILE_WASH" | "PICKUP_WASH_RETURN";

export interface SelectedPlace {
  label: string;
  street: string;
  postcode: string;
  city: string;
  lat: number;
  lng: number;
  /** Signed by the server; the booking API rejects a place that was changed in the browser. */
  signature: string;
}

/** Everything the customer chooses before the booking exists. Prices never live here. */
export interface BookingDraft {
  locale: Locale;
  step: number;
  workflow: WashWorkflow;
  packageId: string;
  scheduledAt: string;
  place: SelectedPlace | null;
  customerName: string;
  customerEmail: string;
  vehicleDescription: string;
}

export function emptyDraft(packageId: string): BookingDraft {
  return {
    locale: "it",
    step: 0,
    workflow: "MOBILE_WASH",
    packageId,
    scheduledAt: "",
    place: null,
    customerName: "",
    customerEmail: "",
    vehicleDescription: "",
  };
}

const { StoreProvider, useStoreContext } = createStoreContext<{ draft: Store<BookingDraft> }>();

/** One store per mounted page. A module-level store would be shared between visitors during SSR. */
export function BookingProvider({ packageId, children }: { packageId: string; children: ReactNode }) {
  const draft = useCreateStore(emptyDraft(packageId));
  return <StoreProvider value={{ draft }}>{children}</StoreProvider>;
}

/** Reads and writes one field; the component renders again only when that field changes. */
export function useDraft<Key extends keyof BookingDraft>(key: Key) {
  const { draft } = useStoreContext();
  const value = useSelector(draft, (state) => state[key]);
  const setValue = useCallback(
    (next: BookingDraft[Key] | ((current: BookingDraft[Key]) => BookingDraft[Key])) => {
      draft.setState((state) => ({
        ...state,
        [key]: typeof next === "function" ? next(state[key]) : next,
      }));
    },
    [draft, key],
  );
  return [value, setValue] as const;
}
