"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import CarTransition from "./car-transition";
import {
  resolveLocale,
  supportedLocales,
  translate,
  type Locale,
  type TranslationKey,
} from "../lib/i18n";

export interface CheckoutPackage {
  id: string;
  slug: string;
  name: string;
  basePriceCents: number;
  durationMin: number;
}

interface Coordinates {
  lat: number;
  lng: number;
}

interface SelectedPlace extends Coordinates {
  label: string;
  street: string;
  postcode: string;
  city: string;
  signature: string;
}

type WashWorkflow = "MOBILE_WASH" | "PICKUP_WASH_RETURN";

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
      return code === "pricing_configuration_missing"
        ? t("pricingConfigMissing")
        : t("pricingUnavailable");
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

export default function CheckoutClient({ packages }: { packages: CheckoutPackage[] }) {
  const [locale, setLocale] = useState<Locale>("it");
  const [step, setStep] = useState(0);
  const [selectedPackageId, setSelectedPackageId] = useState(
    () => recommendPackages(packages).mobile?.id ?? packages[0]?.id ?? "",
  );
  const [workflow, setWorkflow] = useState<WashWorkflow>("MOBILE_WASH");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [vehicleDescription, setVehicleDescription] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [street, setStreet] = useState("");
  const [postcode, setPostcode] = useState("");
  const [city, setCity] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [suggestionStatus, setSuggestionStatus] = useState("");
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
  const [scheduledAt, setScheduledAt] = useState("");
  const [replacesBookingId, setReplacesBookingId] = useState("");
  const [transition, setTransition] = useState<"forward" | "back" | null>(null);
  const transitioning = useRef(false);
  const transitionTimers = useRef<number[]>([]);
  const stepperRef = useRef<HTMLOListElement>(null);

  const selectedPackage = packages.find((item) => item.id === selectedPackageId);
  const quickPackages = useMemo(() => recommendPackages(packages), [packages]);
  const localeTag = { it: "it-CH", de: "de-CH", fr: "fr-CH", en: "en-CH" }[locale];
  const currency = useMemo(() => new Intl.NumberFormat(
    localeTag,
    { style: "currency", currency: "CHF" },
  ), [localeTag]);
  // Always the time in Ticino, wherever the customer's phone is set to.
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(localeTag, {
    timeZone: "Europe/Zurich", weekday: "short", day: "numeric", month: "short",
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
    if (step !== 0 || selectedPlace || query.length < 3) {
      setAddressSuggestions([]);
      setSuggestionStatus("");
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setSuggestionStatus(t("searchingAddresses"));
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

  /** Swaps the page while the car animation hides it; instantly for people who prefer less motion. */
  function changeStep(nextStep: number, applyChanges?: () => void) {
    if (transitioning.current) return;
    const swap = () => {
      applyChanges?.();
      setStep(nextStep);
      window.requestAnimationFrame(() => stepperRef.current?.scrollIntoView({ block: "start" }));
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
    window.requestAnimationFrame(() => {
      document.getElementById("checkout-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function chooseAddress(suggestion: AddressSuggestion) {
    setAddressLine(suggestion.label);
    setStreet(suggestion.street);
    setPostcode(suggestion.postcode);
    setCity(suggestion.city);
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
    setLocationStatus(`${t("addressSelected")}: ${suggestion.label}`);
    setError("");
  }

  function useCurrentLocation() {
    setError("");
    setLocationStatus(t("gettingLocation"));
    setAddressLine("");
    setStreet("");
    setSelectedPlace(null);
    setPostcode("");
    setCity("");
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
        setStreet(streetAddress);
        setPostcode(postcode);
        setCity(addressCity);
        setSelectedPlace({
          ...nextCoordinates,
          label,
          street: streetAddress,
          postcode,
          city: addressCity,
          signature: result.signature,
        });
        const formattedAddress = [
          streetAddress,
          [postcode, addressCity].filter(Boolean).join(" "),
        ].filter(Boolean).join(", ");
        setLocationStatus(`${t("addressFound")}: ${formattedAddress}`);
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

  function continueToEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!selectedPackageId || !selectedPackage) {
      setError(t("choosePackageError"));
      return;
    }
    if (!scheduledAt) {
      setError(t("chooseSlotError"));
      return;
    }
    if (!customerName.trim()) {
      setError(t("enterNameError"));
      return;
    }
    if (!selectedPlace?.street.trim() || selectedPlace.street.trim().length < 4) {
      setError(t("completeAddressError"));
      return;
    }
    if (!selectedPlace) {
      setError(t("chooseAddressError"));
      return;
    }
    changeStep(1);
  }

  async function createBooking(skipEmail: boolean) {
    if (transitioning.current) return;
    setError("");
    const email = skipEmail ? "" : customerEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError(t("emailInvalid"));
      return;
    }
    if (!selectedPackage) {
      setError(t("choosePackageError"));
      setStep(0);
      return;
    }
    if (!selectedPlace) {
      setError(t("chooseAddressError"));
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
          postalCode: postcode || undefined,
          city: city || undefined,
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
          pricing_configuration_missing: "pricingConfigMissing",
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

  return (
    <main className="checkout-shell">
      {transition && <CarTransition direction={transition} />}
      <header className="brand-header">
        <a className="brand" href="/" aria-label={t("brandLabel")}>
          <span className="brand-mark" aria-hidden="true">✦</span>
          LavaJet
        </a>
        <nav className="locale-switcher" aria-label={t("languageLabel")}>
          {supportedLocales.map((supportedLocale) => (
            <button
              aria-pressed={locale === supportedLocale}
              className={locale === supportedLocale ? "active" : ""}
              key={supportedLocale}
              onClick={() => setLocale(resolveLocale(supportedLocale))}
              type="button"
            >
              {supportedLocale.toUpperCase()}
            </button>
          ))}
        </nav>
      </header>

      <section className="hero-card" aria-labelledby="hero-title">
        <div className="hero-copy">
          <div>
            <p className="eyebrow">{t("eyebrow")}</p>
            <h1 id="hero-title">
              {workflow === "MOBILE_WASH" ? t("mobileTitle") : t("pickupTitle")}
            </h1>
            <p className="hero-description">
              {workflow === "MOBILE_WASH"
                ? t("mobileDescription")
                : t("pickupDescription")}
            </p>
          </div>
          <span className="availability"><span aria-hidden="true" /> {t("available")}</span>
        </div>
        <nav className="quick-links" aria-label={t("quickInfo")}>
          <a href="#packages">{t("packagesLink")} <span aria-hidden="true">↘</span></a>
          <a href="#service-modes">{t("optionsLink")} <span aria-hidden="true">↘</span></a>
        </nav>
      </section>

      <section className="workflow-section" id="prices" aria-labelledby="workflow-heading">
        <div className="workflow-heading">
          <div>
            <p className="step-kicker">{t("quickChoice")}</p>
            <h2 id="workflow-heading">{t("carCondition")}</h2>
          </div>
          <span>{t("priceNote")}</span>
        </div>
        <div className="workflow-grid" id="service-modes">
          <button
            type="button"
            className={`workflow-card ${workflow === "MOBILE_WASH" ? "active" : ""}`}
            aria-pressed={workflow === "MOBILE_WASH"}
            onClick={() => chooseWorkflow("MOBILE_WASH")}
            disabled={!quickPackages.mobile}
          >
            <span className="workflow-card-top">
              <span className="workflow-icon" aria-hidden="true">
                <svg viewBox="0 0 48 48" fill="none">
                  <path d="m8 27 3.5-10.5A4 4 0 0 1 15.3 14h17.4a4 4 0 0 1 3.8 2.5L40 27v10h-4v-4H12v4H8V27Z" />
                  <path d="M11 27h26M15 14l2.2 13m15.8-13-2.2 13M13 33h22M15 21h18" />
                  <circle cx="15" cy="30" r="1.2" /><circle cx="33" cy="30" r="1.2" />
                  <path d="M7 8h8m-4-4v8m23-3h7m-3.5-3.5v7" />
                </svg>
              </span>
              <span className="workflow-badge">{t("localBadge")}</span>
            </span>
            <span className="workflow-title">{t("lightCar")}</span>
            <span className="workflow-description">{t("mobileWorkflowDescription")}</span>
            <span className="workflow-card-bottom">
              <span>{quickPackages.mobile?.name ?? t("unavailablePackage")}</span>
              <strong>{quickPackages.mobile ? currency.format(quickPackages.mobile.basePriceCents / 100) : "—"}</strong>
            </span>
            <span className="workflow-selected">{workflow === "MOBILE_WASH" ? t("selected") : t("chooseOption")}</span>
          </button>
          <button
            type="button"
            className={`workflow-card ${workflow === "PICKUP_WASH_RETURN" ? "active" : ""}`}
            aria-pressed={workflow === "PICKUP_WASH_RETURN"}
            onClick={() => chooseWorkflow("PICKUP_WASH_RETURN")}
            disabled={!quickPackages.pickup}
          >
            <span className="workflow-card-top">
              <span className="workflow-icon pickup-icon" aria-hidden="true">
                <svg viewBox="0 0 48 48" fill="none">
                  <path d="M8 29v-5l3-9h19l4 9h5l4 5v8H8v-8Z" />
                  <path d="M11 24h22m-19-9-2 9m14-9 3 9M8 33h35" />
                  <circle cx="16" cy="35" r="3" /><circle cx="34" cy="35" r="3" />
                  <path d="M37 7c-3.3 0-6 2.7-6 6 0 4.5 6 10 6 10s6-5.5 6-10c0-3.3-2.7-6-6-6Z" />
                  <circle cx="37" cy="13" r="1.7" />
                </svg>
              </span>
              <span className="workflow-badge pickup-badge">{t("pickupBadge")}</span>
            </span>
            <span className="workflow-title">{t("dirtyCar")}</span>
            <span className="workflow-description">{t("pickupWorkflowDescription")}</span>
            <span className="workflow-card-bottom">
              <span>{quickPackages.pickup?.name ?? t("unavailablePackage")}</span>
              <strong>{quickPackages.pickup ? currency.format(quickPackages.pickup.basePriceCents / 100) : "—"}</strong>
            </span>
            <span className="workflow-selected">{workflow === "PICKUP_WASH_RETURN" ? t("selected") : t("chooseOption")}</span>
          </button>
        </div>
      </section>

      <ol className="stepper" ref={stepperRef} aria-label={t("stepperLabel")}>
        {steps.map((label, index) => (
          <li className={index === step ? "step active" : index < step ? "step complete" : "step"} key={label}>
            <span className="step-number">{index < step ? "✓" : index + 1}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      {error && <p className="alert error" role="alert">{error}</p>}
      {step === 0 && (
        <form className="checkout-panel" id="checkout-form" onSubmit={continueToEmail}>
          <div className="section-heading">
            <div>
              <p className="step-kicker">{t("stepOne")}</p>
              <h2>{t("serviceAndLocation")}</h2>
              <p>{t("confirmPackageAddress")}</p>
            </div>
            <span className="secure-note">{t("noAccount")}</span>
          </div>

          <fieldset className="package-fieldset" id="packages">
            <legend>{t("choosePackage")}</legend>
            {packages.length === 0 ? (
              <p className="empty-state">{t("packagesUnavailable")}</p>
            ) : (
              <div className="package-list">
                {packages.map((item) => (
                  <label className={`package-card ${selectedPackageId === item.id ? "selected" : ""}`} key={item.id}>
                    <input
                      type="radio"
                      name="package"
                      value={item.id}
                      checked={selectedPackageId === item.id}
                      onChange={() => setSelectedPackageId(item.id)}
                    />
                    <span className="package-content">
                      <span className="package-name">{item.name}</span>
                      <span className="package-duration">{item.durationMin} {t("minutesApprox")}</span>
                    </span>
                    <strong>{currency.format(item.basePriceCents / 100)}</strong>
                  </label>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset className="slot-fieldset" aria-busy={slotsState === "loading"}>
            <legend>{t("chooseSlot")} <span aria-hidden="true">*</span></legend>
            {slotsState === "failed" ? (
              <div className="empty-state" role="status">
                <p>{t("slotsFailed")}</p>
                <button className="text-button" type="button" onClick={() => setSlotsVersion((version) => version + 1)}>
                  {t("tryAgain")}
                </button>
              </div>
            ) : slotsState === "loading" && !availableDays.length ? (
              <p className="empty-state" role="status">{t("slotsLoading")}</p>
            ) : !availableDays.length ? (
              <p className="empty-state" role="status">{t("slotsNone")}</p>
            ) : (
              <>
                <div className="day-list" role="group" aria-label={t("chooseDay")}>
                  {availableDays.map((day) => (
                    <button
                      aria-pressed={selectedDate === day.date}
                      className="day-button"
                      key={day.date}
                      onClick={() => { setSelectedDate(day.date); setScheduledAt(""); }}
                      type="button"
                    >
                      {dayFormat.format(new Date(day.slots[0]))}
                    </button>
                  ))}
                </div>
                <div className="slot-list" role="group" aria-label={t("chooseTime")}>
                  {selectedDay?.slots.map((slot) => (
                    <button
                      aria-pressed={scheduledAt === slot}
                      className="slot-button"
                      disabled={slotsState === "loading"}
                      key={slot}
                      onClick={() => { setScheduledAt(slot); setError(""); }}
                      type="button"
                    >
                      {timeFormat.format(new Date(slot))}
                    </button>
                  ))}
                </div>
                {workflow === "PICKUP_WASH_RETURN" && <p className="slot-note">{t("pickupSlotNote")}</p>}
              </>
            )}
          </fieldset>

          <label className="field-label" htmlFor="customer-name">{t("name")} <span aria-hidden="true">*</span></label>
          <input
            id="customer-name"
            autoComplete="name"
            maxLength={160}
            placeholder={t("namePlaceholder")}
            required
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
          />
          <label className="field-label vehicle-label" htmlFor="vehicle-description">
            {t("vehicleDescription")} <span className="optional">({t("optional")})</span>
          </label>
          <input
            id="vehicle-description"
            autoComplete="off"
            maxLength={160}
            placeholder={t("vehicleDescriptionPlaceholder")}
            value={vehicleDescription}
            onChange={(event) => setVehicleDescription(event.target.value)}
          />

          <div className="location-heading">
            <span className="field-label">{t("serviceAddress")} <span aria-hidden="true">*</span></span>
            <span className="field-hint">{t("serviceRegion")}</span>
          </div>
          <button className="location-button" type="button" onClick={useCurrentLocation}>
            <span aria-hidden="true">⌖</span>
            {t("useCurrentLocation")}
          </button>
          {locationStatus && <p className="location-feedback" role="status">{locationStatus}</p>}
          <label className="field-label" htmlFor="address">{t("addressSearch")}</label>
          <div className="address-search">
            <input
              id="address"
              autoComplete="street-address"
              maxLength={240}
              placeholder={t("addressPlaceholder")}
              required
              type="text"
              value={addressLine}
              role="combobox"
              aria-autocomplete="list"
              aria-controls="address-suggestions"
              aria-expanded={addressSuggestions.length > 0}
              onChange={(event) => {
                setAddressLine(event.target.value);
                setSelectedPlace(null);
                setStreet("");
                setPostcode("");
                setCity("");
                setLocationStatus("");
              }}
            />
            {addressSuggestions.length > 0 && (
              <ul className="address-suggestions" id="address-suggestions" role="listbox" aria-label={t("addressListLabel")}>
                {addressSuggestions.map((suggestion) => (
                  <li key={suggestion.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedPlace?.label === suggestion.label}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => chooseAddress(suggestion)}
                    >
                      <span className="suggestion-pin" aria-hidden="true">⌖</span>
                      <span>
                        <strong>{suggestion.label}</strong>
                        <small>{[suggestion.street, suggestion.postcode, suggestion.city].filter(Boolean).join(", ")}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {suggestionStatus && <p className="location-feedback" role="status">{suggestionStatus}</p>}
          {!selectedPlace && (
            <p className="selected-address">{t("selectAddress")}</p>
          )}
          <div className="address-fields">
            <div>
              <label className="field-label" htmlFor="street">{t("streetNumber")}</label>
              <input
                id="street"
                autoComplete="address-line1"
                maxLength={240}
                placeholder={t("streetPlaceholder")}
                required
                value={street}
                onChange={(event) => {
                  setStreet(event.target.value);
                  setSelectedPlace(null);
                  setLocationStatus("");
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="postcode">{t("postalCode")}</label>
              <input
                id="postcode"
                autoComplete="postal-code"
                maxLength={16}
                placeholder={t("postalCodePlaceholder")}
                value={postcode}
                onChange={(event) => {
                  setPostcode(event.target.value);
                  setSelectedPlace(null);
                  setLocationStatus("");
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="city">{t("city")}</label>
              <input
                id="city"
                autoComplete="address-level2"
                maxLength={120}
                placeholder={t("cityPlaceholder")}
                value={city}
                onChange={(event) => {
                  setCity(event.target.value);
                  setSelectedPlace(null);
                  setLocationStatus("");
                }}
              />
            </div>
          </div>

          <button
            className="button primary full-width"
            type="submit"
            disabled={!selectedPlace || busy}
          >
            {t("continue")} <span aria-hidden="true">→</span>
          </button>
        </form>
      )}

      {step === 1 && (
        <section className="checkout-panel">
          <div className="section-heading">
            <div>
              <p className="step-kicker">{t("stepTwo")}</p>
              <h2>{t("receiveUpdates")}</h2>
              <p>{t("emailPrompt")}</p>
            </div>
          </div>
          <label className="field-label" htmlFor="customer-email">{t("emailLabel")} <span className="optional">({t("optional")})</span></label>
          <input
            id="customer-email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            placeholder={t("emailPlaceholder")}
            type="email"
            value={customerEmail}
            onChange={(event) => setCustomerEmail(event.target.value)}
          />
          <div className="button-stack">
            <button className="button primary full-width" disabled={busy} onClick={() => void createBooking(false)} type="button">
              {busy ? t("calculating") : t("continue")}
              {!busy && <span aria-hidden="true">→</span>}
            </button>
            <button className="button secondary full-width" disabled={busy} onClick={() => void createBooking(true)} type="button">
              {t("skipForNow")}
            </button>
          </div>
          <button className="text-button" onClick={() => changeStep(0)} type="button">{t("backToService")}</button>
        </section>
      )}

      {step === 2 && booking && (
        <section className="checkout-panel">
          <div className="section-heading">
            <div>
              <p className="step-kicker">{t("stepThree")}</p>
              <h2>{confirmation ? t("confirmationTitle") : t("reviewPayment")}</h2>
              <p>{t("bookingCode")}: {booking.booking.code} · {t("serverPriced")}.</p>
            </div>
          </div>
          {confirmation && (
            <div className="confirmation-card" role="status">
              <strong>{t("confirmationTitle")}</strong>
              <span>{t("confirmationId")}: {confirmation.booking.code}</span>
              <span>{t("currentStatus")}: {confirmation.booking.status === "pending" ? t("pendingStatus") : t("confirmedDemoStatus")}</span>
              <span>{t("payOnSiteMessage")}</span>
            </div>
          )}
          <dl className="order-summary">
            <div><dt>{t("package")}</dt><dd>{selectedPackage?.name ?? t("mobileTitle")}</dd></div>
            <div><dt>{t("serviceMode")}</dt><dd>{workflow === "MOBILE_WASH" ? t("mobileService") : t("pickupService")}</dd></div>
            <div><dt>{t("dateTime")}</dt><dd>{dayFormat.format(new Date(scheduledAt))}, {timeFormat.format(new Date(scheduledAt))}</dd></div>
            <div><dt>{t("name")}</dt><dd>{customerName}</dd></div>
            <div><dt>{t("address")}</dt><dd>{booking.booking.addressLine}{[postcode, city].filter(Boolean).length ? `, ${[postcode, city].filter(Boolean).join(" ")}` : ""}</dd></div>
            <div><dt>{t("startingPrice")}</dt><dd>{currency.format(booking.quote.basePriceCents / 100)}</dd></div>
            <div><dt>{t("travel")}</dt><dd>{currency.format(booking.quote.travelFeeCents / 100)}</dd></div>
            <div><dt>{t("roadDistance")}</dt><dd>{booking.quote.distanceKm.toFixed(1)} km</dd></div>
            <div className="summary-total"><dt>{t("total")}</dt><dd>{currency.format(booking.quote.totalCents / 100)}</dd></div>
          </dl>
          {!confirmation && (
            <>
              <div className="payment-note">
                {t("pspMethods")}
                <span>{t("pspUnavailable")}</span>
              </div>
              <div className="button-stack">
                <button className="button success-button full-width" disabled={busy || !confirmationKey} onClick={() => void choosePayment("PAY_ON_SITE")} type="button">
                  {busy ? t("registering") : t("payOnSite")}
                </button>
              </div>
            </>
          )}
          {!confirmation && (
            <button className="text-button" onClick={() => changeStep(1, () => {
              setReplacesBookingId(booking.booking.id);
              setBooking(null);
              setConfirmation(null);
              setConfirmationKey("");
            })} type="button">
              {t("back")}
            </button>
          )}
        </section>
      )}

      <footer className="page-footer">
        <span>{t("mobileFooter")}</span>
        <span>{t("serverFooter")}</span>
      </footer>
    </main>
  );
}
