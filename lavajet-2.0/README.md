# LavaJet 2.0

Test version of the LavaJet site on TanStack Start. The live site is in the parent folder.

```bash
pnpm install
cp .env.example .env.local   # fill in DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL and BOOKING_RATE_LIMIT_HMAC_SECRET
pnpm db:generate && pnpm db:deploy && pnpm db:seed
pnpm operator:create
pnpm dev
```

Site: http://localhost:3000. Washer's panel: http://localhost:3000/lavador.

Decisions, gotchas and deployment notes are in [AGENTS.md](AGENTS.md).
