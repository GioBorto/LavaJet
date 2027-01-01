<!-- intent-skills:start -->
## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:
- Run `pnpm exec intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `pnpm exec intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.
<!-- intent-skills:end -->

# LavaJet 2.0

A test port of the LavaJet booking site from Next.js to TanStack Start. Version 1 lives in the parent
folder, stays the live site and must not be changed from here. Reply to the owner in Portuguese, in plain words.

## How it was created

```bash
npx @tanstack/cli@latest create my-tanstack-app --agent --package-manager pnpm --tailwind --deployment vercel --add-ons better-auth,prisma
npx @tanstack/intent@latest install
npx @tanstack/intent@latest list
```

The command ran in a scratch folder; its output became this folder, without the demo pages.
Skills read before porting: `@tanstack/react-start#lifecycle/migrate-from-nextjs`,
`@tanstack/react-start#react-start`, `@tanstack/router-core#router-core/auth-and-guards`.

## Stack

| Part | Choice |
|---|---|
| Framework | TanStack Start and Router (React 19, Vite 8, Nitro) |
| Booking draft | TanStack Store, `src/lib/booking-store.tsx` |
| Login | Better Auth, e-mail and password, washer only |
| Database | PostgreSQL through Prisma 7 with the `pg` adapter |
| Styles | Version 1's CSS in Tailwind 4's base layer, plus utilities |
| Hosting | Vercel (`vercel.json`, Nitro detects it) |
| Agent tooling | TanStack CLI (`.cta.json`) and Intent (block above) |

## Where things are

| Version 1 | Here |
|---|---|
| `app/page.tsx` | `src/routes/index.tsx`, data from `src/functions/packages.ts` |
| `app/layout.tsx` | `src/routes/__root.tsx` |
| `app/checkout-client.tsx` | `src/components/checkout.tsx` |
| `app/api/**/route.ts` | `src/server/api/*.ts`, exposed by thin files in `src/routes/api/` |
| `lib/*` | `src/server/*` (server) and `src/lib/*` (shared) |
| `lavador.html` | `src/server/panel.html`, served by `src/routes/lavador.ts` |
| (none) | `src/routes/login.tsx`, `src/routes/api/auth/$.ts` |

## Decisions

- The booking endpoints stay HTTP routes with the same addresses and answers, so the tests of version 1 still apply.
- Prices, service area and status changes are decided on the server only.
- Private routes accept the login session, or `BOOKING_API_SECRET` as a bearer token for scheduled jobs.
  Each route checks by itself; page guards are only for navigation.
- Nobody can sign up. `pnpm operator:create` makes the washer's account.
- The booking store is created per mounted page. A module-level store would be shared between visitors during SSR.

## Environment

See `.env.example`. New compared with version 1: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, and `OPERATOR_EMAIL` / `OPERATOR_PASSWORD` for the account script only.

## Deployment (not done yet)

1. Use a separate database. Run `pnpm db:deploy`, `pnpm db:seed` and `pnpm operator:create` against it.
2. In Vercel, import the repository with Root Directory `lavajet-2.0`, and add the variables.
3. The build command is `pnpm build`; it generates the Prisma client first.

## Gotchas

- `src/generated` is not committed. Run `pnpm db:generate` after installing. The CLI's own first build failed for this reason.
- Better Auth needs zod 4. With zod 3 the build only warns, and login breaks when used.
- Prisma 7 words connection errors differently; `src/server/database-url.ts` and `database-error.ts` keep the log labels.
- With a Supabase address that has `sslmode=require`, `pg` may check the certificate more strictly than Prisma 6. Not tested.
- A server route answers only the methods it lists; the rest would render a page. Hence `ANY: methodNotAllowed`.
- The visitor's IP comes from Vercel's headers. Version 1 trusts a Netlify header, which could be forged here.
- Migration SQL uses table names `auth_*`; the Prisma models keep Better Auth's names.

## Not ported one to one

- The washer's panel is still one HTML document with plain JavaScript, not React.
- The old Supabase Edge Function, `index.html` and `foundation/` stay in version 1 only.
- "SaaS starter": the command has no such template. The landing page, login and private area exist; plans,
  billing and teams do not, because LavaJet takes payment on site.

## Motion

`src/components/motion.tsx` and `src/styles/motion.css` hold the small movements of the booking page; the panel keeps its own in `panel.html`.
In the panel, steps that cannot be undone are confirmed by holding the button (`data-hold`), not by a dialog. Screen readers get the dialog.

## Checks

`pnpm typecheck`, `pnpm build`, and `TEST_DATABASE_URL=... pnpm test` with a disposable, migrated and seeded
database. Without that variable the database tests are skipped.

## Next steps

Publish a preview on Vercel, test address search, e-mail and photos there, then decide whether to move.
