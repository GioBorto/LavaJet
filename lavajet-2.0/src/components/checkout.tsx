import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Car from "./car";
import CarTransition from "./car-transition";
import { DayStrip, PressButton, WaterDrop } from "./motion";
import {
  resolveLocale,
  supportedLocales,
  translate,
  type TranslationKey,
} from "#/lib/i18n";

import { BookingProvider, useDraft, type WashWorkflow } from "#/lib/booking-store";

export interface CheckoutPackage {
  id: string;
  slug: string;
  name: string;
  basePriceCents: number;
  durationMin: number;
}

interface AddressSuggestion {
  id: string | number;
  label: string;
  street: string;
  postcode: string;
  city: string;
  lat: number;
  lng: number;
  signature: string;
}

interface AvailableDay {
  date: string;
  slots: string[];
}

interface CreatedBooking {
  booking: {
    id: string;
    code: string;
    addressLine: string;
  };
  quote: {
    basePriceCents: number;
    travelFeeCents: number;
    totalCents: number;
    distanceKm: number;
  };
}

interface ConfirmationResult {
  booking: CreatedBooking["booking"] & {
    status: string;
    totalCents: number;
    travelFeeCents: number;
    subtotalCents: number;
    distanceKm: number | string | null;
  };
  mode: "PAY_ON_SITE";
  idempotent: boolean;
}

// Keep in step with the car-transition animations in globals.css.
const TRANSITION_MS = 1_300;
const TRANSITION_COVERED_MS = 650;

function messageForBookingError(code: string, t: (key: TranslationKey) => string): string {
  switch (code) {
    case "out_of_service_area":
      return t("locationOutside");
    case "address_not_found":
      return t("addressNotFound");
    case "address_location_mismatch":
      return t("addressMismatch");
    case "package_unavailable":
      return t("packageUnavailable");
    case "slot_unavailable":
      return t("slotTaken");
    case "availability_unavailable":
      return t("slotsFailed");
    case "pricing_unavailable":
    case "pricing_configuration_missing":
    case "distance_calculation_failed":
    case "address_validation_unavailable":
      return t("pricingUnavailable");
    case "rate_limit_exceeded":
      return t("rateLimited");
    default:
      return t("bookingFailed");
  }
}

function recommendPackages(packages: CheckoutPackage[]) {
  const normalized = (value: string) => value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const findPackage = (slugs: string[], nameTerms: string[], fallbackIndex: number) =>
    packages.find((item) => slugs.some((term) => normalized(item.slug).includes(term)))
    ?? packages.find((item) => nameTerms.some((term) => normalized(item.name).includes(term)))
    ?? packages[fallbackIndex]
    ?? packages[0];
  return {
    mobile: findPackage(["essenzial", "basic", "essential"], ["essenzial", "basic", "leve"], 0),
    pickup: findPackage(["completa", "complete", "detalh"], ["completa", "complete", "detalh", "bem sujo"], 1),
  };
}

export default function Checkout({ packages }: { packages: CheckoutPackage[] }) {
  return (
    <BookingProvider packageId={recommendPackages(packages).mobile?.id ?? ""}>
      <CheckoutSteps packages={packages} />
    </BookingProvider>
  );
}

function LanguageSwitch({ label }: { label: string }) {
  const [locale, setLocale] = useDraft("locale");
  return (
    <nav className="languages" aria-label={label} style={{ "--chosen": supportedLocales.indexOf(locale) } as CSSProperties}>
      {supportedLocales.map((item) => (
        <button aria-pressed={locale === item} key={item} onClick={() => setLocale(resolveLocale(item))} type="button">
          {item.toUpperCase()}
        </button>
      ))}
    </nav>
  );
}

function CheckoutSteps({ packages }: { packages: CheckoutPackage[] }) {
  const [locale] = useDraft("locale");
  const [step, setStep] = useDraft("step");
  const [selectedPackageId, setSelectedPackageId] = useDraft("packageId");
  const [workflow, setWorkflow] = useDraft("workflow");
  const [customerName, setCustomerName] = useDraft("customerName");
  const [customerEmail, setCustomerEmail] = useDraft("customerEmail");
  const [vehicleDescription, setVehicleDescription] = useDraft("vehicleDescription");
  const [addressLine, setAddressLine] = useState("");
  const [selectedPlace, setSelectedPlace] = useDraft("place");
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [suggestionStatus, setSuggestionStatus] = useState("");
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [locationStatus, setLocationStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [booking, setBooking] = useState<CreatedBooking | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [confirmationKey, setConfirmationKey] = useState("");
  const [availableDays, setAvailableDays] = useState<AvailableDay[]>([]);
  const [slotsState, setSlotsState] = useState<"loading" | "ready" | "failed">("loading");
  const [slotsVersion, setSlotsVersion] = useState(0);
  const [selectedDate, setSelectedDate] = useState("");
  const [scheduledAt, setScheduledAt] = useDraft("scheduledAt");
  const [replacesBookingId, setReplacesBookingId] = useState("");
  const [transition, setTransition] = useState<"forward" | "back" | null>(null);
  const transitioning = useRef(false);
  const transitionTimers = useRef<number[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);

  const selectedPackage = packages.find((item) => item.id === selectedPackageId);
  const quickPackages = useMemo(() => recommendPackages(packages), [packages]);
  const localeTag = { it: "it-CH", de: "de-CH", fr: "fr-CH", en: "en-CH" }[locale];
  const currency = useMemo(() => new Intl.NumberFormat(
    localeTag,
    { style: "currency", currency: "CHF" },
  ), [localeTag]);
  // Always the time in Ticino, wherever the customer's phone is set to.
  const weekdayFormat = useMemo(() => new Intl.DateTimeFormat(localeTag, {
    timeZone: "Europe/Zurich", weekday: "short",
  }), [localeTag]);
  const longDayFormat = useMemo(() => new Intl.DateTimeFormat(localeTag, {
    timeZone: "Europe/Zurich", weekday: "long", day: "numeric", month: "long",
  }), [localeTag]);
  const monthFormat = useMemo(() => new Intl.DateTimeFormat(localeTag, {
    timeZone: "Europe/Zurich", month: "short",
  }), [localeTag]);
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(localeTag, {
    timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }), [localeTag]);
  const selectedDay = availableDays.find((day) => day.date === selectedDate);
  const t = (key: TranslationKey) => translate(locale, key);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const steps = [t("stepService"), t("stepEmail"), t("stepPayment")];

  useEffect(() => {
    const query = addressLine.trim();
    if (step !== 1 || selectedPlace || query.length < 3) {
      setAddressSuggestions([]);
      setSuggestionStatus("");
      setSearchingAddress(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setSuggestionStatus(t("searchingAddresses"));
      setSearchingAddress(true);
      try {
        const response = await fetch(`/api/geocode/search?q=${encodeURIComponent(query)}`, {
          method: "GET",
          signal: controller.signal,
        });
        const result = await response.json() as { results?: AddressSuggestion[] };
        if (!response.ok) throw new Error("address_search_failed");
        const suggestions = result.results ?? [];
        setAddressSuggestions(suggestions);
        setSuggestionStatus(
          suggestions.length ? t("selectCorrectAddress") : t("noAddressFound"),
        );
      } catch {
        if (!controller.signal.aborted) {
          setAddressSuggestions([]);
          setSuggestionStatus(t("addressSuggestionsUnavailable"));
        }
      } finally {
        if (!controller.signal.aborted) setSearchingAddress(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [addressLine, step, selectedPlace, locale]);

  useEffect(() => {
    if (step !== 0 || !selectedPackageId) return;
    const controller = new AbortController();
    setSlotsState("loading");
    void (async () => {
      try {
        const query = new URLSearchParams({ packageId: selectedPackageId, workflow });
        const response = await fetch(`/api/availability?${query}`, { signal: controller.signal });
        const result = await response.json() as { days?: AvailableDay[] };
        if (!response.ok || !result.days) throw new Error("availability_failed");
        const days = result.days;
        if (controller.signal.aborted) return;
        setAvailableDays(days);
        setSelectedDate((current) => days.some((day) => day.date === current) ? current : days[0]?.date ?? "");
        setScheduledAt((current) => days.some((day) => day.slots.includes(current)) ? current : "");
        setSlotsState("ready");
      } catch {
        if (controller.signal.aborted) return;
        setAvailableDays([]);
        setScheduledAt("");
        setSlotsState("failed");
      }
    })();
    return () => controller.abort();
  }, [step, selectedPackageId, workflow, slotsVersion]);

  useEffect(() => () => transitionTimers.current.forEach((timer) => window.clearTimeout(timer)), []);

  // Once booked, bring the clean car and the code into view.
  useEffect(() => {
    if (!confirmation) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stageRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [confirmation]);

  /** Swaps the page while the car animation hides it; instantly for people who prefer less motion. */
  function changeStep(nextStep: number, applyChanges?: () => void) {
    if (transitioning.current) return;
    const swap = () => {
      applyChanges?.();
      setStep(nextStep);
      window.requestAnimationFrame(() => stageRef.current?.scrollIntoView({ block: "start" }));
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      swap();
      return;
    }
    transitioning.current = true;
    setTransition(nextStep > step ? "forward" : "back");
    transitionTimers.current = [
      window.setTimeout(swap, TRANSITION_COVERED_MS),
      window.setTimeout(() => {
        transitioning.current = false;
        setTransition(null);
      }, TRANSITION_MS),
    ];
  }

  function returnToSlots(message: string) {
    if (booking) setReplacesBookingId(booking.booking.id);
    setBooking(null);
    setConfirmationKey("");
    setScheduledAt("");
    setSlotsVersion((version) => version + 1);
    setStep(0);
    setError(message);
  }

  function chooseWorkflow(nextWorkflow: WashWorkflow) {
    const recommendedPackage = nextWorkflow === "MOBILE_WASH"
      ? quickPackages.mobile
      : quickPackages.pickup;
    setWorkflow(nextWorkflow);
    if (recommendedPackage) setSelectedPackageId(recommendedPackage.id);
    setStep(0);
    setError("");
  }

  function chooseAddress(suggestion: AddressSuggestion) {
    setAddressLine(suggestion.label);
    setSelectedPlace({
      label: suggestion.label,
      street: suggestion.street,
      postcode: suggestion.postcode,
      city: suggestion.city,
      lat: suggestion.lat,
      lng: suggestion.lng,
      signature: suggestion.signature,
    });
    setAddressSuggestions([]);
    setSuggestionStatus("");
    setLocationStatus("");
    setError("");
  }

  function changeAddress() {
    setSelectedPlace(null);
    window.requestAnimationFrame(() => document.getElementById("address")?.focus());
  }

  function useCurrentLocation() {
    setError("");
    setLocationStatus(t("gettingLocation"));
    setAddressLine("");
    setSelectedPlace(null);
    setAddressSuggestions([]);
    if (!navigator.geolocation) {
      setLocationStatus(t("locationUnavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const nextCoordinates = { lat: coords.latitude, lng: coords.longitude };
      setLocationStatus(t("locationObtained"));
      try {
        const response = await fetch("/api/geocode/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(nextCoordinates),
        });
        const result = await response.json() as {
          address?: { addressLine?: string; postalCode?: string; city?: string };
          signature?: string;
          error?: string;
        };
        if (result.error === "out_of_service_area") {
          setLocationStatus(t("locationOutside"));
          return;
        }
        if (!response.ok || !result.address?.addressLine || !result.signature) {
          throw new Error("reverse_geocoding_failed");
        }
        const streetAddress = result.address.addressLine;
        const postcode = result.address.postalCode ?? "";
        const addressCity = result.address.city ?? "";
        const label = [
          streetAddress,
          [postcode, addressCity].filter(Boolean).join(" "),
        ].filter(Boolean).join(", ");
        setAddressLine(label);
        setSelectedPlace({
          ...nextCoordinates,
          label,
          street: streetAddress,
          postcode,
          city: addressCity,
          signature: result.signature,
        });
        setLocationStatus("");
      } catch {
        setLocationStatus(t("formatAddressFailed"));
      }
    }, (positionError) => {
      if (positionError.code === positionError.PERMISSION_DENIED) {
        setLocationStatus(t("locationDenied"));
      } else if (positionError.code === positionError.TIMEOUT) {
        setLocationStatus(t("locationTimeout"));
      } else {
        setLocationStatus(t("locationFailed"));
      }
    }, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 });
  }

  function continueToDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!selectedPackage) setError(t("choosePackageError"));
    else if (!scheduledAt) setError(t("chooseSlotError"));
    else changeStep(1);
  }

  async function createBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || transitioning.current) return;
    setError("");
    const email = customerEmail.trim();
    if (!selectedPlace) {
      setError(t("chooseAddressError"));
      document.getElementById("address")?.focus();
      return;
    }
    if (selectedPlace.street.trim().length < 4) {
      setError(t("completeAddressError"));
      return;
    }
    if (!customerName.trim()) {
      setError(t("enterNameError"));
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError(t("emailInvalid"));
      return;
    }
    if (!selectedPackage) {
      setError(t("choosePackageError"));
      setStep(0);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: customerName.trim(),
          customerEmail: email || null,
          vehicleDescription: vehicleDescription.trim() || null,
          addressLine: selectedPlace.street,
          postalCode: selectedPlace.postcode || undefined,
          city: selectedPlace.city || undefined,
          selectedPlace,
          packageId: selectedPackage.id,
          workflow,
          scheduledAt,
          ...(replacesBookingId ? { replacesBookingId } : {}),
        }),
      });
      const result = await response.json() as CreatedBooking & { error?: string };
      if (!response.ok) {
        const message = messageForBookingError(result.error ?? "", t);
        if (result.error === "slot_unavailable") returnToSlots(message);
        else setError(message);
        return;
      }
      setReplacesBookingId("");
      setBooking(result);
      setConfirmation(null);
      setConfirmationKey(crypto.randomUUID());
      changeStep(2);
    } catch {
      setError(t("connectionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function choosePayment(mode: "PAY_ON_SITE") {
    if (!booking) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/bookings/${encodeURIComponent(booking.booking.id)}/payment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": confirmationKey,
        },
        body: JSON.stringify({ mode }),
      });
      const result = await response.json() as {
        error?: string;
        booking?: ConfirmationResult["booking"];
        idempotent?: boolean;
      };
      if (result.error === "slot_unavailable") {
        returnToSlots(t("slotTaken"));
        return;
      }
      if (!response.ok) {
        const confirmationErrors: Record<string, TranslationKey> = {
          quote_changed: "quoteChanged",
          out_of_service_area: "locationOutside",
          package_unavailable: "packageUnavailable",
          pricing_configuration_missing: "pricingUnavailable",
          booking_confirmation_conflict: "confirmationConflict",
          idempotency_key_conflict: "confirmationConflict",
        };
        setError(t(confirmationErrors[result.error ?? ""] ?? "confirmFailed"));
        return;
      }
      if (!result.booking) {
        setError(t("confirmFailed"));
        return;
      }
      setBooking({
        ...booking,
        booking: {
          ...booking.booking,
          id: result.booking.id,
          code: result.booking.code,
          addressLine: result.booking.addressLine,
        },
        quote: {
          basePriceCents: result.booking.subtotalCents,
          travelFeeCents: result.booking.travelFeeCents,
          totalCents: result.booking.totalCents,
          distanceKm: Number(result.booking.distanceKm ?? booking.quote.distanceKm),
        },
      });
      setConfirmation({ booking: result.booking, mode, idempotent: result.idempotent ?? false });
    } catch {
      setError(t("confirmationConnectionFailed"));
    } finally {
      setBusy(false);
    }
  }

  const durationLabel = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${t("minutesApprox")} ${[hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ")}`;
  };
  const placeLine = (place: { street: string; postcode: string; city: string }) => [
    place.street === place.city ? "" : place.street,
    [place.postcode, place.city].filter(Boolean).join(" "),
  ].filter(Boolean).join(", ");
  // The car in the picture gets cleaner with every step, and is spotless once the wash is booked.
  const dirt = confirmation ? 0 : Math.max(1, Math.min(
    workflow === "PICKUP_WASH_RETURN" ? 4 : 2,
    4 - step - (scheduledAt ? 1 : 0),
  ));
  const conditions = [
    { id: "MOBILE_WASH", name: t("lightCar"), text: t("mobileWorkflowDescription"), ready: quickPackages.mobile },
    { id: "PICKUP_WASH_RETURN", name: t("dirtyCar"), text: t("pickupWorkflowDescription"), ready: quickPackages.pickup },
  ] as const;
  const errorMessage = error && <p className="alert" role="alert">{error}</p>;

  return (
    <main className="page">
      {transition && <CarTransition direction={transition} dirt={dirt} />}
      <header className="top">
        <a className="brand" href="/" aria-label={t("brandLabel")}>LavaJet</a>
        <LanguageSwitch label={t("languageLabel")} />
      </header>

      <section className="intro" aria-labelledby="page-title">
        <h1 id="page-title">{workflow === "MOBILE_WASH" ? t("mobileTitle") : t("pickupTitle")}</h1>
        <p>{workflow === "MOBILE_WASH" ? t("mobileDescription") : t("pickupDescription")}</p>
        <div className="stage" ref={stageRef}><Car dirt={dirt} /></div>
      </section>

      <div className="sheet">
        <ol className="steps" aria-label={t("stepperLabel")}>
          {steps.map((label, index) => (
            <li aria-current={index === step ? "step" : undefined} className={index < step || confirmation ? "done" : ""} key={label}>
              {label}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <form onSubmit={continueToDetails}>
            <fieldset>
              <legend>{t("carCondition")}</legend>
              <div className="conditions">
                {conditions.map((item) => (
                  <label className="condition" key={item.id}>
                    <input
                      type="radio"
                      name="condition"
                      checked={workflow === item.id}
                      disabled={!item.ready}
                      onChange={() => chooseWorkflow(item.id)}
                    />
                    <strong>{item.name}</strong>
                    <span>{item.text}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend>{t("choosePackage")}</legend>
              {packages.length === 0 ? (
                <p className="note">{t("packagesUnavailable")}</p>
              ) : (
                <div className="packages">
                  {packages.map((item) => (
                    <label className="package" key={item.id}>
                      <input
                        type="radio"
                        name="package"
                        value={item.id}
                        checked={selectedPackageId === item.id}
                        onChange={() => setSelectedPackageId(item.id)}
                      />
                      <strong>{item.name}</strong>
                      <span>{durationLabel(item.durationMin)}</span>
                      <b>{currency.format(item.basePriceCents / 100)}</b>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            <fieldset aria-busy={slotsState === "loading"}>
              <legend>{t("chooseSlot")}</legend>
              {slotsState === "failed" ? (
                <div className="note" role="status">
                  <p>{t("slotsFailed")}</p>
                  <button className="link" type="button" onClick={() => setSlotsVersion((version) => version + 1)}>
                    {t("tryAgain")}
                  </button>
                </div>
              ) : slotsState === "loading" && !availableDays.length ? (
                <div role="status" aria-label={t("slotsLoading")}>
                  <div className="days">{Array.from({ length: 8 }, (_, index) => <span className="day skeleton" key={index} />)}</div>
                  <div className="times">{Array.from({ length: 10 }, (_, index) => <span className="time skeleton" key={index} />)}</div>
                </div>
              ) : !availableDays.length ? (
                <p className="note" role="status">{t("slotsNone")}</p>
              ) : (
                <>
                  <DayStrip label={t("chooseDay")}>
                    {availableDays.map((day) => {
                      const date = new Date(day.slots[0]);
                      return (
                        <button
                          aria-label={longDayFormat.format(date)}
                          aria-pressed={selectedDate === day.date}
                          className="day"
                          key={day.date}
                          onClick={() => { setSelectedDate(day.date); setScheduledAt(""); }}
                          type="button"
                        >
                          <span>{weekdayFormat.format(date).replace(".", "")}</span>
                          <b>{Number(day.date.slice(8))}</b>
                          <span>{monthFormat.format(date).replace(".", "")}</span>
                        </button>
                      );
                    })}
                  </DayStrip>
                  <div className="times" role="group" aria-label={t("chooseTime")}>
                    {selectedDay?.slots.map((slot) => (
                      <button
                        aria-pressed={scheduledAt === slot}
                        className="time"
                        disabled={slotsState === "loading"}
                        key={slot}
                        onClick={() => { setScheduledAt(slot); setError(""); }}
                        type="button"
                      >
                        {timeFormat.format(new Date(slot))}
                      </button>
                    ))}
                  </div>
                  {workflow === "PICKUP_WASH_RETURN" && <p className="hint">{t("pickupSlotNote")}</p>}
                </>
              )}
            </fieldset>

            {errorMessage}
            <div className="next">
              {selectedPackage && (
                <p><b>{currency.format(selectedPackage.basePriceCents / 100)}</b> {t("priceNote")}</p>
              )}
              <PressButton type="submit">{t("continue")}</PressButton>
            </div>
          </form>
        )}

        {step === 1 && (
          <form onSubmit={(event) => void createBooking(event)} noValidate>
            <h2>{t("serviceAddress")}</h2>
            {selectedPlace ? (
              <div className="place" role="status">
                <p>
                  <strong>{selectedPlace.street}</strong>
                  <span>{[selectedPlace.postcode, selectedPlace.city].filter(Boolean).join(" ")}</span>
                </p>
                <button className="link" type="button" onClick={changeAddress}>{t("change")}</button>
              </div>
            ) : (
              <>
                <label htmlFor="address">{t("streetNumber")}</label>
                <div className="address-search">
                  <input
                    id="address"
                    autoComplete="street-address"
                    maxLength={240}
                    placeholder={t("addressPlaceholder")}
                    type="text"
                    value={addressLine}
                    aria-describedby="address-hint"
                    onChange={(event) => {
                      setAddressLine(event.target.value);
                      setLocationStatus("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowDown" && addressSuggestions.length) {
                        event.preventDefault();
                        document.querySelector<HTMLButtonElement>("#address-suggestions button")?.focus();
                      }
                    }}
                  />
                  {(addressSuggestions.length > 0 || searchingAddress) && (
                    <ul className="suggestions" id="address-suggestions" aria-busy={searchingAddress} aria-label={t("addressListLabel")}>
                      {addressSuggestions.length === 0 && [0, 1, 2].map((row) => (
                        <li aria-hidden="true" key={`skeleton-${row}`}><div className="skeleton" /></li>
                      ))}
                      {addressSuggestions.map((suggestion) => (
                        <li key={suggestion.id}>
                          <button type="button" onClick={() => chooseAddress(suggestion)}>{suggestion.label}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <p className="hint" id="address-hint" role="status">
                  {locationStatus || suggestionStatus || t("selectAddress")}
                </p>
                <button className="link" type="button" onClick={useCurrentLocation}>{t("useCurrentLocation")}</button>
              </>
            )}

            <h2>{t("receiveUpdates")}</h2>
            <label htmlFor="customer-name">{t("name")}</label>
            <input
              id="customer-name"
              autoComplete="name"
              maxLength={160}
              placeholder={t("namePlaceholder")}
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
            />
            <label htmlFor="vehicle-description">{t("vehicleDescription")} <span>({t("optional")})</span></label>
            <input
              id="vehicle-description"
              autoComplete="off"
              maxLength={160}
              placeholder={t("vehicleDescriptionPlaceholder")}
              value={vehicleDescription}
              onChange={(event) => setVehicleDescription(event.target.value)}
            />
            <label htmlFor="customer-email">{t("emailLabel")} <span>({t("optional")})</span></label>
            <input
              id="customer-email"
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              placeholder={t("emailPlaceholder")}
              type="email"
              aria-describedby="email-hint"
              value={customerEmail}
              onChange={(event) => setCustomerEmail(event.target.value)}
            />
            <p className="hint" id="email-hint">{t("emailPrompt")}</p>

            {errorMessage}
            <div className="next">
              <button className="link" disabled={busy} onClick={() => changeStep(0)} type="button">{t("backToService")}</button>
              <PressButton busy={busy} busyLabel={t("calculating")} type="submit">{t("seeTotal")}</PressButton>
            </div>
          </form>
        )}

        {step === 2 && booking && (
          <section aria-labelledby="summary-title">
            {confirmation ? (
              <div className="confirmed" role="status">
                <h2 id="summary-title"><WaterDrop />{t("confirmationTitle")}</h2>
                <p className="code"><span>{t("bookingCode")}</span> <b>{confirmation.booking.code}</b></p>
                <p className="hint">{t("keepCode")}</p>
              </div>
            ) : <h2 id="summary-title">{t("reviewPayment")}</h2>}
            <p className="when">
              {longDayFormat.format(new Date(scheduledAt))}, <b>{timeFormat.format(new Date(scheduledAt))}</b>
            </p>
            <dl className="details">
              <div><dt>{t("address")}</dt><dd>{selectedPlace ? placeLine(selectedPlace) : booking.booking.addressLine}</dd></div>
              <div><dt>{t("serviceMode")}</dt><dd>{workflow === "MOBILE_WASH" ? t("mobileService") : t("pickupService")}</dd></div>
              <div><dt>{t("name")}</dt><dd>{customerName}{vehicleDescription.trim() && `, ${vehicleDescription.trim()}`}</dd></div>
            </dl>
            <dl className="bill">
              <div><dt>{t("startingPrice")} {selectedPackage?.name}</dt><dd>{currency.format(booking.quote.basePriceCents / 100)}</dd></div>
              <div>
                <dt>{t("travel")} <small>({booking.quote.distanceKm.toFixed(1)} km)</small></dt>
                <dd>{currency.format(booking.quote.travelFeeCents / 100)}</dd>
              </div>
              <div className="total"><dt>{t("total")}</dt><dd>{currency.format(booking.quote.totalCents / 100)}</dd></div>
            </dl>
            <p className="hint">{t("pspUnavailable")}</p>

            {errorMessage}
            {!confirmation && (
              <div className="next">
                <button className="link" disabled={busy} onClick={() => changeStep(1, () => {
                  setReplacesBookingId(booking.booking.id);
                  setBooking(null);
                  setConfirmation(null);
                  setConfirmationKey("");
                })} type="button">
                  {t("back")}
                </button>
                <PressButton busy={busy} busyLabel={t("registering")} disabled={!confirmationKey} onClick={() => void choosePayment("PAY_ON_SITE")}>
                  {t("payOnSite")}
                </PressButton>
              </div>
            )}
          </section>
        )}
        <footer className="foot">{t("mobileFooter")}</footer>
      </div>
    </main>
  );
}
