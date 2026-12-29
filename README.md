# LavaJet

## Verificação da notificação de serviço concluído

O envio de e-mail é feito exclusivamente pela Edge Function `notify-booking-done`.
Configure `DATABASE_WEBHOOK_SECRET`, `RESEND_API_KEY` e `RESEND_FROM_EMAIL` como
secrets do projeto Supabase/staging; não use essas variáveis no navegador nem as
grave no repositório. O webhook de banco deve enviar `POST` para a função com o
header `x-webhook-secret` e um evento `UPDATE` da tabela `bookings`. O registro
precisa conter `booking_id`, `status: "done"` e um `customer_email` válido.

Teste local, sem chaves e sem chamadas de rede (o Resend é substituído por um
fetch falso nos testes):

```sh
deno test supabase/functions/notify-booking-done/index_test.ts
```

Para validar em staging:

1. Configure os três secrets no ambiente Supabase de staging e implante a função:
   `supabase functions deploy notify-booking-done --project-ref "$SUPABASE_STAGING_PROJECT_REF"`.
2. Configure o Database Webhook de staging para `bookings` / `UPDATE`, apontando
   para a URL da função e enviando `x-webhook-secret` com o secret configurado.
3. Conclua um booking de teste com e-mail controlado pela equipe. Verifique o
   recebimento no Resend e reenvie o mesmo evento para confirmar a chave estável
   `booking-done/<booking_id>`. O Resend aplica idempotência por tempo limitado;
   para deduplicação permanente, será necessário registrar envios no banco.

Respostas esperadas: `200` enviado ou evento de conclusão duplicado; `400`
JSON/payload inválido; `401` segredo ausente/incorreto no header; `405` método
não permitido; `500` configuração server-side ausente; `502` falha do Resend.
Os corpos de erro são genéricos e não incluem secrets nem stack traces.

## Validação local

Copie `.env.example` para `.env` e preencha os valores. Use um banco descartável:
a migração `0001_init` cria a tabela `bookings` e falha onde a do protótipo já existe.

```sh
npm ci
npx prisma generate
npx prisma validate
npx prisma migrate deploy
npm run prisma:seed
npm run typecheck
npm test
npm run test:foundation   # requer Deno
python3 scripts/validate-lavajet-local.py
npm run build
```

Os testes de integração só rodam com `TEST_DATABASE_URL` apontando para um banco
descartável, já migrado e com seed. Eles gravam pedidos nesse banco.

## Publicação na Netlify

O `netlify.toml` já define o build. Cadastre em *Site configuration → Environment
variables*, com escopo que inclua **Functions**. Nunca use o prefixo `NEXT_PUBLIC_`.

| Variável | Valor |
|---|---|
| `DATABASE_URL` | Supabase, *Transaction pooler* (porta 6543), com `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Supabase, *Session pooler* (porta 5432) |
| `BOOKING_API_SECRET` | Senha do painel `/lavador`: `openssl rand -hex 32` |
| `BOOKING_RATE_LIMIT_HMAC_SECRET` | Outro valor: `openssl rand -hex 32` |
| `MAX_SERVICE_RADIUS_KM` | `100` |
| `TRAVEL_BANDS_KM` | `5,10,15,20,25,40,60,80,100` |
| `TRAVEL_BANDS_FEES_CENTS` | `0,500,1000,1500,2000,3500,5000,7000,9000` |
| `BOOKING_OPEN_DAYS`, `BOOKING_OPEN_TIME`, `BOOKING_CLOSE_TIME` | Opcionais: dias e horas de trabalho. Padrão: segunda a sábado (`1,2,3,4,5,6`), `08:00` às `18:00`; as outras opções de horário estão no `.env.example` |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Opcionais: sem elas, o pedido funciona e o e-mail não sai |

A agenda do painel `/lavador` fecha dias e horários pela tabela `schedule_blocks` (migração `0006`). Aplique a migração antes de publicar esta versão. O site aceita só endereços do Ticino; `MAX_SERVICE_RADIUS_KM` e as faixas de deslocamento definem até onde e por quanto.

As migrações não rodam no deploy. Execute `npx prisma migrate deploy` antes de
publicar uma versão que altere o banco.
