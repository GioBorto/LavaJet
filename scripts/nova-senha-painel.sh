#!/bin/bash
# Creates a new password for the washer panel (/lavador) and saves it on the "lavajet" Netlify project.
# It replaces only BOOKING_API_SECRET. The new password is shown here and never written to disk.
set -eu
SITE="19ec5a58-a1b0-48b2-8029-8201ee238902"
netlify() { npx -y netlify-cli@latest "$@"; }
stop() { echo; echo "PAROU: $1" >&2; exit 1; }

command -v npx >/dev/null || stop "falta o Node.js neste computador (https://nodejs.org)."

echo "1/2  Ligando à Netlify (se abrir o navegador, clique em Authorize)..."
netlify login || stop "não foi possível entrar na Netlify."

echo "2/2  Criando a senha nova do painel..."
PANEL=$(node -p 'crypto.randomBytes(24).toString("hex")')
netlify env:set BOOKING_API_SECRET "$PANEL" --site "$SITE" --force >/dev/null 2>&1 \
  || stop "a Netlify não aceitou a senha. A senha antiga continua valendo."

echo
echo "PRONTO. Senha nova do painel do lavador (guarde e não mande no chat):"
echo
echo "$PANEL"
echo
if command -v pbcopy >/dev/null && printf %s "$PANEL" | pbcopy; then
  echo "Ela já está copiada: cole com Cmd+V no app Senhas ou numa nota protegida."
fi
echo "Avise no chat: senha nova criada. Ela vale depois da próxima publicação."
