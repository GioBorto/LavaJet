"use client";

import { useMemo, useState, type FormEvent } from "react";

export interface CheckoutPackage {
  id: string;
  name: string;
  basePriceCents: number;
  durationMin: number;
}

interface Coordinates {
  lat: number;
  lng: number;
}

interface CreatedBooking {
  booking: {
    id: string;
    code: string;
    addressLine: string;
    lat: number | null;
    lng: number | null;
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
    case "distance_calculation_failed":
    case "address_validation_unavailable":
      return "Não foi possível calcular o preço agora. Tente novamente em instantes.";
    case "rate_limit_exceeded":
      return "Muitas tentativas em sequência. Aguarde um momento e tente novamente.";
    default:
      return "Não foi possível registrar o pedido. Verifique os dados e tente novamente.";
  }
}

export default function CheckoutClient({ packages }: { packages: CheckoutPackage[] }) {
  const [step, setStep] = useState(0);
  const [selectedPackageId, setSelectedPackageId] = useState(packages[0]?.id ?? "");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [locationStatus, setLocationStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [booking, setBooking] = useState<CreatedBooking | null>(null);
  const [paymentMessage, setPaymentMessage] = useState("");

  const selectedPackage = packages.find((item) => item.id === selectedPackageId);
  const startingPrice = useMemo(
    () => packages.reduce<number | null>(
      (lowest, item) => lowest === null ? item.basePriceCents : Math.min(lowest, item.basePriceCents),
      null,
    ),
    [packages],
  );

  function useCurrentLocation() {
    setError("");
    setLocationStatus("Obtendo sua localização…");
    if (!navigator.geolocation) {
      setLocationStatus("Geolocalização indisponível. Digite o endereço manualmente.");
      return;
    }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const nextCoordinates = { lat: coords.latitude, lng: coords.longitude };
      setCoordinates(nextCoordinates);
      setLocationStatus("Localização obtida. Procurando o endereço…");
      try {
        const response = await fetch("/api/geocode/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(nextCoordinates),
        });
        const result = await response.json() as {
          address?: { addressLine?: string };
        };
        if (!response.ok || !result.address?.addressLine) {
          throw new Error("reverse_geocoding_failed");
        }
        setAddressLine(result.address.addressLine);
        setLocationStatus("Endereço preenchido pela sua localização.");
      } catch {
        setLocationStatus("Localização salva. Digite o endereço para confirmar o ponto.");
      }
    }, () => {
      setLocationStatus("Não foi possível obter a localização. Você pode digitar o endereço.");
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
    if (addressLine.trim().length < 4) {
      setError("Informe um endereço completo ou use sua localização atual.");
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
          addressLine: addressLine.trim(),
          ...(coordinates ? { lat: coordinates.lat, lng: coordinates.lng } : {}),
          packageId: selectedPackage.id,
          workflow: "MOBILE_WASH",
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
            <h1 id="hero-title">Lavagem Móvel · Melide</h1>
            <p className="hero-description">Seu carro limpo, sem sair de casa.</p>
          </div>
          <span className="availability"><span aria-hidden="true" /> Disponível</span>
        </div>
        <div className="hero-prices" id="prices">
          <div className="hero-price">
            <span>Preço inicial</span>
            <strong>{startingPrice === null ? "—" : currency.format(startingPrice / 100)}</strong>
          </div>
          <div className="hero-price">
            <span>Deslocamento</span>
            <strong>Calculado no checkout</strong>
          </div>
        </div>
        <nav className="quick-links" aria-label="Informações rápidas">
          <a href="#packages">Ver pacotes <span aria-hidden="true">↘</span></a>
          <a href="#prices">Ver preços <span aria-hidden="true">↘</span></a>
        </nav>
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
        <form className="checkout-panel" onSubmit={continueToEmail}>
          <div className="section-heading">
            <div>
              <p className="step-kicker">PASSO 1 DE 3</p>
              <h2>Serviço &amp; Local</h2>
              <p>Escolha seu pacote e onde faremos a lavagem.</p>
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
            <label className="field-label" htmlFor="address">Endereço do serviço <span aria-hidden="true">*</span></label>
            <span className="field-hint">Dentro da área de Melide</span>
          </div>
          <button className="location-button" type="button" onClick={useCurrentLocation}>
            <span aria-hidden="true">⌖</span>
            Usar minha localização atual
          </button>
          {locationStatus && <p className="location-feedback" role="status">{locationStatus}</p>}
          <textarea
            id="address"
            autoComplete="street-address"
            maxLength={240}
            placeholder="Rua, número, cidade e código postal"
            required
            rows={3}
            value={addressLine}
            onChange={(event) => {
              setAddressLine(event.target.value);
              setCoordinates(null);
            }}
          />
          {coordinates && (
            <p className="coordinate-note">
              Localização selecionada: {coordinates.lat.toFixed(5)}, {coordinates.lng.toFixed(5)}
            </p>
          )}

          <button className="button primary full-width" type="submit">Continuar <span aria-hidden="true">→</span></button>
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
            <div><dt>Nome</dt><dd>{customerName}</dd></div>
            <div><dt>Endereço</dt><dd>{booking.booking.addressLine}</dd></div>
            {booking.booking.lat !== null && booking.booking.lng !== null && (
              <div><dt>Coordenadas</dt><dd>{booking.booking.lat.toFixed(5)}, {booking.booking.lng.toFixed(5)}</dd></div>
            )}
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
