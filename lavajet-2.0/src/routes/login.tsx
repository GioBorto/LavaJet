import { useState, type FormEvent } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { isSignedIn } from "#/functions/session";
import { authClient } from "#/lib/auth-client";

export const Route = createFileRoute("/login")({
  // The panel is a plain HTML document, so reaching it always reloads the page.
  beforeLoad: async () => {
    if (await isSignedIn()) throw redirect({ href: "/lavador", reloadDocument: true });
  },
  head: () => ({ meta: [{ title: "LavaJet, painel do lavador" }, { name: "robots", content: "noindex" }] }),
  component: LoginPage,
});

function LoginPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    const result = await authClient.signIn.email({
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
    }).catch(() => ({ error: { status: 0 } }));
    if (!result.error) {
      window.location.assign("/lavador");
      return;
    }
    setBusy(false);
    setError(
      result.error.status === 401 ? "E-mail ou senha errados. Confira e tente de novo."
        : result.error.status === 429 ? "Muitas tentativas. Espere um minuto e tente de novo."
          : "Não foi possível entrar. Tente de novo em instantes.",
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-[calc(100%-24px)] max-w-[420px] flex-col justify-center py-10" lang="pt">
      <a className="brand mb-5 px-1.5 text-on-water" href="/">LavaJet</a>
      <div className="sheet mb-0">
        <form onSubmit={signIn}>
          <h1 className="mb-5 text-[25px] leading-tight font-bold tracking-tight">Painel do lavador</h1>
          <label htmlFor="email">E-mail</label>
          <input autoComplete="username" id="email" name="email" required type="email" />
          <label htmlFor="password">Senha</label>
          <input autoComplete="current-password" id="password" name="password" required type="password" />
          {error && <p className="alert" role="alert">{error}</p>}
          <div className="next">
            <button className="button" disabled={busy} type="submit">{busy ? "Entrando…" : "Entrar"}</button>
          </div>
        </form>
      </div>
    </main>
  );
}
