#!/bin/bash
# Saves the server settings of the "lavajet" project on Netlify from the owner's own computer.
# The password is typed here, goes straight to Netlify and is never shown or written to disk.
set -eu
SITE="19ec5a58-a1b0-48b2-8029-8201ee238902"
netlify() { npx -y netlify-cli@latest "$@"; }
stop() { echo; echo "PAROU: $1" >&2; exit 1; }

command -v npx >/dev/null || stop "falta o Node.js neste computador (https://nodejs.org)."

echo "1/3  Ligando à Netlify (se abrir o navegador, clique em Authorize)..."
netlify login || stop "não foi possível entrar na Netlify."

echo
echo "2/3  No Supabase: botão Connect > Transaction pooler > copie o endereço."
echo "     Cole aqui como está, com [YOUR-PASSWORD], e aperte Enter:"
read -r ADDRESS
echo "     Agora a senha do banco (não aparece enquanto digita) e Enter:"
read -rs PASSWORD
echo

URLS=$(ADDRESS="$ADDRESS" PASSWORD="$PASSWORD" node -e '
  const text = process.env.ADDRESS.trim().replace(/^["\x27]|["\x27]$/g, "");
  const match = /^postgres(?:ql)?:\/\/(postgres\.ovoqkfmxaaaccowcsdqq):.*@([a-z0-9.-]+\.pooler\.supabase\.com)(?::\d+)?\//.exec(text);
  if (!match) { console.error("o endereço não é o Transaction pooler do projeto LavaJet."); process.exit(1); }
  if (!process.env.PASSWORD) { console.error("a senha ficou vazia."); process.exit(1); }
  const base = `postgresql://${match[1]}:${encodeURIComponent(process.env.PASSWORD)}@${match[2]}`;
  console.log(`${base}:6543/postgres?pgbouncer=true&connection_limit=1`);
  console.log(`${base}:5432/postgres`);
') || stop "confira o endereço e a senha e rode o comando de novo. Nada foi alterado."
unset PASSWORD

save() {
  netlify env:set "$1" "$2" --site "$SITE" --force >/dev/null 2>&1 || stop "a Netlify não aceitou $1."
  echo "     $1: guardada"
}
missing() {
  CURRENT=$(netlify env:get "$1" --site "$SITE" --context production --json 2>/dev/null) \
    || stop "não foi possível ler as variáveis do projeto lavajet."
  case "$CURRENT" in *"\"$1\""*) return 1 ;; *) return 0 ;; esac
}

echo
echo "3/3  Guardando no projeto lavajet..."
save DATABASE_URL "$(echo "$URLS" | sed -n 1p)"
save DIRECT_URL "$(echo "$URLS" | sed -n 2p)"
if missing BOOKING_RATE_LIMIT_HMAC_SECRET; then
  save BOOKING_RATE_LIMIT_HMAC_SECRET "$(node -p 'crypto.randomBytes(32).toString("hex")')"
else
  echo "     BOOKING_RATE_LIMIT_HMAC_SECRET: já existia, não mudei"
fi
PANEL=""
if missing BOOKING_API_SECRET; then
  PANEL=$(node -p 'crypto.randomBytes(24).toString("hex")')
  save BOOKING_API_SECRET "$PANEL"
else
  echo "     BOOKING_API_SECRET: já existia, não mudei"
fi

echo
echo "PRONTO. Avise no chat: chave colocada."
if [ -n "$PANEL" ]; then
  echo "Senha do painel do lavador (guarde num lugar seguro e não mande no chat):"
  echo "$PANEL"
fi
