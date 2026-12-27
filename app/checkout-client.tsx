"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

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

const currency = new Intl.NumberFormat("de-CH", {
  style: "currency",
  currency: "CHF",
});

const steps = ["Serviço & Local", "E-mail (opcional)", "Pagamento"];

function messageForBookingError(code: string): string {
  switch (code) {
    case "out_of_service_area":
      return "Este endereço fica fora da nossa área de atendimento. Estamos atendendo em Melide e região.";
    case "address_not_found":
      return "Não conseguimos localizar esse endereço. Confira o texto ou use sua localização atual.";
    case "address_location_mismatch":
      return "O endereço não corresponde à localização selecionada. Atualize o endereço ou tente novamente.";
    case "package_unavailable":
      return "Este pacote não está mais disponível. Atualize a página e escolha outro.";
    case "pricing_unavailable":
    case "pricing_configuration_missing":
    case "distance_calculation_failed":
    case "address_validation_unavailable":
      return code === "pricing_configuration_missing"
        ? "A tabela de deslocamento ainda não está configurada no servidor. Nenhum valor foi cobrado; tente novamente mais tarde."
        : "Não foi possível calcular o preço agora. Tente novamente em instantes.";
    case "rate_limit_exceeded":
      return "Muitas tentativas em sequência. Aguarde um momento e tente novamente.";
    default:
      return "Não foi possível registrar o pedido. Verifique os dados e tente novamente.";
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
  const [step, setStep] = useState(0);
  const [selectedPackageId, setSelectedPackageId] = useState(
    () => recommendPackages(packages).mobile?.id ?? packages[0]?.id ?? "",
  );
  const [workflow, setWorkflow] = useState<WashWorkflow>("MOBILE_WASH");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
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
  const [paymentMessage, setPaymentMessage] = useState("");

  const selectedPackage = packages.find((item) => item.id === selectedPackageId);
  const quickPackages = useMemo(() => recommendPackages(packages), [packages]);

  useEffect(() => {
    const query = addressLine.trim();
    if (step !== 0 || selectedPlace || query.length < 3) {
      setAddressSuggestions([]);
      setSuggestionStatus("");
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setSuggestionStatus("A procurar endereços…");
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
          suggestions.length ? "Selecione o endereço correto." : "Nenhum endereço encontrado. Continue digitando.",
        );
      } catch {
        if (!controller.signal.aborted) {
          setAddressSuggestions([]);
          setSuggestionStatus("Sugestões indisponíveis. Você pode informar o endereço manualmente.");
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [addressLine, step, selectedPlace]);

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
    });
    setAddressSuggestions([]);
    setSuggestionStatus("");
    setLocationStatus(`Endereço selecionado: ${suggestion.label}`);
    setError("");
  }

  function useCurrentLocation() {
    setError("");
    setLocationStatus("A obter localização…");
    setAddressLine("");
    setStreet("");
    setSelectedPlace(null);
    setPostcode("");
    setCity("");
    setAddressSuggestions([]);
    if (!navigator.geolocation) {
      setLocationStatus("A geolocalização não está disponível. Digite o endereço manualmente.");
      return;
    }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const nextCoordinates = { lat: coords.latitude, lng: coords.longitude };
      setLocationStatus("Localização obtida. Procurando o endereço…");
      try {
        const response = await fetch("/api/geocode/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(nextCoordinates),
        });
        const result = await response.json() as {
          address?: { addressLine?: string; postalCode?: string; city?: string };
        };
        if (!response.ok || !result.address?.addressLine) {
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
        });
        const formattedAddress = [
          streetAddress,
          [postcode, addressCity].filter(Boolean).join(" "),
        ].filter(Boolean).join(", ");
        setLocationStatus(`Endereço encontrado: ${formattedAddress}`);
      } catch {
        setLocationStatus("Não foi possível formatar o endereço. Digite-o abaixo para confirmar.");
      }
    }, (positionError) => {
      if (positionError.code === positionError.PERMISSION_DENIED) {
        setLocationStatus("A localização foi negada. Você pode digitar o endereço.");
      } else if (positionError.code === positionError.TIMEOUT) {
        setLocationStatus("A localização demorou demasiado. Tente novamente ou digite o endereço.");
      } else {
        setLocationStatus("Não foi possível obter a localização. Você pode digitar o endereço.");
      }
    }, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 });
  }

  function continueToEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!selectedPackageId || !selectedPackage) {
      setError("Escolha um pacote para continuar.");
      return;
    }
    if (!customerName.trim()) {
      setError("Informe seu nome para continuar.");
      return;
    }
    if (!selectedPlace?.street.trim() || selectedPlace.street.trim().length < 4) {
      setError("Informe um endereço completo ou use sua localização atual.");
      return;
    }
    if (!selectedPlace) {
      setError("Selecione um endereço da lista.");
      return;
    }
    setStep(1);
  }

  async function createBooking(skipEmail: boolean) {
    setError("");
    setPaymentMessage("");
    const email = skipEmail ? "" : customerEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Confira o e-mail ou escolha “Pular por agora”.");
      return;
    }
    if (!selectedPackage) {
      setError("Escolha um pacote para continuar.");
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
          addressLine: selectedPlace.street,
          postalCode: postcode || undefined,
          city: city || undefined,
          selectedPlace,
          packageId: selectedPackage.id,
          workflow,
        }),
      });
      const result = await response.json() as CreatedBooking & { error?: string };
      if (!response.ok) {
        setError(messageForBookingError(result.error ?? ""));
        return;
      }
      setBooking(result);
      setStep(2);
    } catch {
      setError("Falha de conexão ao registrar o pedido. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function choosePayment(mode: "MOCK_CHECKOUT" | "PAY_ON_SITE") {
    if (!booking) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/bookings/${encodeURIComponent(booking.booking.id)}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) {
        setError("Não foi possível confirmar esta opção de pagamento.");
        return;
      }
      setPaymentMessage(result.message ?? "Pedido registrado.");
    } catch {
      setError("Falha de conexão ao confirmar o pagamento.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="checkout-shell">
      <header className="brand-header">
        <a className="brand" href="/" aria-label="LavaJet, início">
          <span className="brand-mark" aria-hidden="true">✦</span>
          LavaJet
        </a>
      </header>

      <section className="hero-card" aria-labelledby="hero-title">
        <div className="hero-copy">
          <div>
            <p className="eyebrow">LAVAJET · TICINO</p>
            <h1 id="hero-title">
              {workflow === "MOBILE_WASH" ? "Lavagem Móvel · Melide" : "Buscar e levar · Melide"}
            </h1>
            <p className="hero-description">
              {workflow === "MOBILE_WASH"
                ? "Seu carro limpo, sem sair de casa."
                : "Recolhemos o carro, lavamos em Melide e devolvemos."}
            </p>
          </div>
          <span className="availability"><span aria-hidden="true" /> Disponível</span>
        </div>
        <nav className="quick-links" aria-label="Informações rápidas">
          <a href="#packages">Ver pacotes <span aria-hidden="true">↘</span></a>
          <a href="#service-modes">Ver opções <span aria-hidden="true">↘</span></a>
        </nav>
      </section>

      <section className="workflow-section" id="prices" aria-labelledby="workflow-heading">
        <div className="workflow-heading">
          <div>
            <p className="step-kicker">ESCOLHA RÁPIDA</p>
            <h2 id="workflow-heading">Como está o seu carro?</h2>
          </div>
          <span>Valores do pacote · deslocamento à parte</span>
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
              <span className="workflow-badge">NO LOCAL</span>
            </span>
            <span className="workflow-title">Carro levemente sujo · No local</span>
            <span className="workflow-description">Lavamos no endereço indicado, dentro do raio de atendimento de Melide.</span>
            <span className="workflow-card-bottom">
              <span>{quickPackages.mobile?.name ?? "Pacote indisponível"}</span>
              <strong>{quickPackages.mobile ? currency.format(quickPackages.mobile.basePriceCents / 100) : "—"}</strong>
            </span>
            <span className="workflow-selected">{workflow === "MOBILE_WASH" ? "✓ Selecionado" : "Escolher opção →"}</span>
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
              <span className="workflow-badge pickup-badge">BUSCAR &amp; LEVAR</span>
            </span>
            <span className="workflow-title">Carro bem sujo · Buscar e levar a Melide</span>
            <span className="workflow-description">Recolhemos o carro, lavamos na base em Melide e devolvemos no seu endereço.</span>
            <span className="workflow-card-bottom">
              <span>{quickPackages.pickup?.name ?? "Pacote indisponível"}</span>
              <strong>{quickPackages.pickup ? currency.format(quickPackages.pickup.basePriceCents / 100) : "—"}</strong>
            </span>
            <span className="workflow-selected">{workflow === "PICKUP_WASH_RETURN" ? "✓ Selecionado" : "Escolher opção →"}</span>
          </button>
        </div>
      </section>

      <ol className="stepper" aria-label="Etapas do checkout">
        {steps.map((label, index) => (
          <li className={index === step ? "step active" : index < step ? "step complete" : "step"} key={label}>
            <span className="step-number">{index < step ? "✓" : index + 1}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      {error && <p className="alert error" role="alert">{error}</p>}
      {paymentMessage && <p className="alert success" role="status">{paymentMessage}</p>}

      {step === 0 && (
        <form className="checkout-panel" id="checkout-form" onSubmit={continueToEmail}>
          <div className="section-heading">
            <div>
              <p className="step-kicker">PASSO 1 DE 3</p>
              <h2>Serviço &amp; Local</h2>
              <p>Confira o pacote da opção escolhida e informe o endereço.</p>
            </div>
            <span className="secure-note">Sem cadastro</span>
          </div>

          <fieldset className="package-fieldset" id="packages">
            <legend>Escolha um pacote</legend>
            {packages.length === 0 ? (
              <p className="empty-state">Pacotes indisponíveis no momento. Tente novamente mais tarde.</p>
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
                      <span className="package-duration">{item.durationMin} min aprox.</span>
                    </span>
                    <strong>{currency.format(item.basePriceCents / 100)}</strong>
                  </label>
                ))}
              </div>
            )}
          </fieldset>

          <label className="field-label" htmlFor="customer-name">Nome <span aria-hidden="true">*</span></label>
          <input
            id="customer-name"
            autoComplete="name"
            maxLength={160}
            placeholder="Como podemos chamar você?"
            required
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
          />

          <div className="location-heading">
            <span className="field-label">Endereço do serviço <span aria-hidden="true">*</span></span>
            <span className="field-hint">Dentro da área de Melide</span>
          </div>
          <button className="location-button" type="button" onClick={useCurrentLocation}>
            <span aria-hidden="true">⌖</span>
            Usar minha localização atual
          </button>
          {locationStatus && <p className="location-feedback" role="status">{locationStatus}</p>}
          <label className="field-label" htmlFor="address">Endereço / busca automática</label>
          <div className="address-search">
            <input
              id="address"
              autoComplete="street-address"
              maxLength={240}
              placeholder="Digite o endereço para buscar..."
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
              <ul className="address-suggestions" id="address-suggestions" role="listbox" aria-label="Sugestões de endereço">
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
            <p className="selected-address">Selecione um endereço da lista.</p>
          )}
          <div className="address-fields">
            <div>
              <label className="field-label" htmlFor="street">Rua / Número</label>
              <input
                id="street"
                autoComplete="address-line1"
                maxLength={240}
                placeholder="Rua e número"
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
              <label className="field-label" htmlFor="postcode">CEP</label>
              <input
                id="postcode"
                autoComplete="postal-code"
                maxLength={16}
                placeholder="Ex.: 6815"
                value={postcode}
                onChange={(event) => {
                  setPostcode(event.target.value);
                  setSelectedPlace(null);
                  setLocationStatus("");
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="city">Cidade</label>
              <input
                id="city"
                autoComplete="address-level2"
                maxLength={120}
                placeholder="Cidade"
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
            Continuar <span aria-hidden="true">→</span>
          </button>
        </form>
      )}

      {step === 1 && (
        <section className="checkout-panel">
          <div className="section-heading">
            <div>
              <p className="step-kicker">PASSO 2 DE 3</p>
              <h2>Receba atualizações</h2>
              <p>Informe seu e-mail para receber o recibo e o aviso de carro pronto.</p>
            </div>
          </div>
          <label className="field-label" htmlFor="customer-email">E-mail <span className="optional">(opcional)</span></label>
          <input
            id="customer-email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            placeholder="voce@exemplo.ch"
            type="email"
            value={customerEmail}
            onChange={(event) => setCustomerEmail(event.target.value)}
          />
          <div className="button-stack">
            <button className="button primary full-width" disabled={busy} onClick={() => void createBooking(false)} type="button">
              {busy ? "Calculando seu pedido…" : "Continuar"}
              {!busy && <span aria-hidden="true">→</span>}
            </button>
            <button className="button secondary full-width" disabled={busy} onClick={() => void createBooking(true)} type="button">
              Pular por agora
            </button>
          </div>
          <button className="text-button" onClick={() => setStep(0)} type="button">← Voltar para serviço &amp; local</button>
        </section>
      )}

      {step === 2 && booking && (
        <section className="checkout-panel">
          <div className="section-heading">
            <div>
              <p className="step-kicker">PASSO 3 DE 3</p>
              <h2>Revise e escolha como pagar</h2>
              <p>Pedido {booking.booking.code} · preço calculado pelo servidor.</p>
            </div>
          </div>
          <dl className="order-summary">
            <div><dt>Pacote</dt><dd>{selectedPackage?.name ?? "Lavagem móvel"}</dd></div>
            <div><dt>Atendimento</dt><dd>{workflow === "MOBILE_WASH" ? "Lavagem no local" : "Buscar, lavar em Melide e devolver"}</dd></div>
            <div><dt>Nome</dt><dd>{customerName}</dd></div>
            <div><dt>Endereço</dt><dd>{booking.booking.addressLine}{[postcode, city].filter(Boolean).length ? `, ${[postcode, city].filter(Boolean).join(" ")}` : ""}</dd></div>
            <div><dt>Preço inicial</dt><dd>{currency.format(booking.quote.basePriceCents / 100)}</dd></div>
            <div><dt>Deslocamento</dt><dd>{currency.format(booking.quote.travelFeeCents / 100)}</dd></div>
            <div><dt>Distância rodoviária</dt><dd>{booking.quote.distanceKm.toFixed(1)} km</dd></div>
            <div className="summary-total"><dt>Total</dt><dd>{currency.format(booking.quote.totalCents / 100)}</dd></div>
          </dl>
          <div className="payment-note">
            Apple Pay · TWINT · Visa · Mastercard
            <span>Checkout PSP ainda não conectado; nenhum pagamento será cobrado nesta demonstração.</span>
          </div>
          <div className="button-stack">
            <button className="button success-button full-width" disabled={busy} onClick={() => void choosePayment("MOCK_CHECKOUT")} type="button">
              {busy ? "Registrando…" : "Pagar agora"}
            </button>
            <button className="button secondary full-width" disabled={busy} onClick={() => void choosePayment("PAY_ON_SITE")} type="button">
              Confirmar e pagar no local
            </button>
          </div>
          <button className="text-button" onClick={() => { setStep(1); setBooking(null); setPaymentMessage(""); }} type="button">
            ← Voltar
          </button>
        </section>
      )}

      <footer className="page-footer">
        <span>Lavagem móvel em Melide, Ticino</span>
        <span>Preço e área confirmados no servidor</span>
      </footer>
    </main>
  );
}
