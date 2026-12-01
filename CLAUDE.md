# TikBase

TikTok Shop analytics. Find products that are selling, the creators moving them,
and the videos doing the work. Free tier sees a slice; Pro sees the numbers.

## Layout

| path | what lives there |
|---|---|
| `api/*.ts` | Vercel serverless functions — one file, one endpoint, default-exported handler |
| `api/_lib/` | helpers the handlers share (`resolve-tier.ts`, `paging.ts`, `upstream.ts`, `image-guard.ts`, `avatar-cache.ts`). Under `api/` because Vercel does not ship imports from outside it; import with an explicit `.js` |
| `server/routes.ts` | Express dev server. It runs the real `api/` handlers, it does not copy them (only the Stripe webhook has its own copy, for the raw body). **Every new `api/` handler needs a route here or it 404s in dev** |
| `client/src/pages/` | one file per route; `client/src/components/` for shared UI |
| `shared/` | code the pipeline and client both import (`creator-key.js`). Nothing an `api/` handler needs — see `api/_lib/` |
| `pipeline/` | nightly cron work — discovery, snapshots, precompute. Runs under bare `node` |
| `migrations/manual/` | dated `.sql`, applied by hand. The only schema history there is |
| `probes/` | written-up investigations. Read before re-deriving something |

Routing is wouter over the hash. `'/dashboard/*'`, not `'/dashboard/:rest*'` —
the named-param form matches a single trailing segment.

## Design system

One language, two themes (`.dark` on `<html>`, default is dark, a stored choice
wins, "system" is opt-in; `lib/theme.tsx`, `lib/theme-resolve.ts`, and the inline script in `index.html`). Tokens live in `client/src/index.css`.

- **Accent: violet, set once per theme** (`--primary`, `--primary-bright`). Never
  write a colour literal in a component. Use `text-primary-bright` for small text on
  a primary tint, `text-on-media` for text on photos and video covers.
- **Type:** the platform UI face (`-apple-system`, SF Pro, Inter, system-ui). Numbers
  use the same face with tabular figures: the `font-mono` class is kept as the
  "this is a number" marker and maps to the same family. Big headlines are tight
  (`.display`, `.headline`, `.title-lg`), body is loose.
- **No emojis.** Not in the UI, not in copy, not in commit messages.
- **Shape:** 16 to 24px radii (`rounded-xl` cards via `.surface`, `rounded-2xl`
  sheets and tiles), pills for chips, buttons and search. Hairline borders plus
  layered soft shadows (`shadow-soft`, `shadow-lift`, `shadow-float`).
- **Chrome:** translucent blurred nav, sticky header and tab bar (`.glass`).
  Spring motion through framer-motion, wrapped in `MotionRoot` so
  `prefers-reduced-motion` is honoured.
- **Pages:** page shell `px-5 md:px-8`, `PageHeader`, category `ChipRow`, `SortMenu`,
  filters in a bottom sheet on phones (`FilterSheet`). Lists are image-first cards
  (`ProductCard`, `VideoCard`); products have a list view at xl and up.
- **Images:** always `Thumb` (fixed ratio, lazy, shimmer, designed placeholder when a
  signed CDN url 403s) or `Face` for avatars. Never a raw `<img>` for catalogue art.
  Stored CDN urls are signed and already expired, so art is always requested through
  `/api/thumb?product_id=|vid=` and `/api/avatar?key=` (`avatarSrc()` in `lib/images.ts`),
  never from `image_url`, `cover_image_url` or `avatar_url`. The proxies resolve a fresh
  image from the public TikTok video page (`api/_lib/tiktok-page.ts`, no credits, oEmbed
  no longer returns thumbnails) and cache the bytes in Storage.
- **Gates:** a free lock is a blurred, inert preview plus an upgrade card
  (`LockedPreview` / `UpgradeCard`). Which features are gated is decided by the API.
- Naming: the people in the leaderboard are **creators** ("Creators" in nav, "Top
  Creators" on the page). "Affiliate" is only a metric (commission-label share).

## Numbers must not lie

- An absent figure is `N/A` (the `NA` component, with a tooltip saying why), **never
  `$0` or `0%`, and never a lone dash**. `$0` asserts the thing sold nothing; N/A says
  we have no figure. Different claims.
- Paid-only fields are **omitted from the response** for free callers, not
  zeroed or truncated. Tier comes from the bearer token via
  `api/_lib/resolve-tier.ts` — never from a query param. There is one copy; do not add another.
- Enforce limits server-side. `?limit=100&page=3` must not widen a free slice.
  Neither may `?sort=`: cut the free slice first, then sort it (`rankForCaller`).
- A failed request is not an empty result. "Could not ask" is a 503 from the
  server and a "couldn't load" state in the client, never `isPaid:false`, `[]`
  or "No products".
- Say what a number covers when the coverage is partial ("20 of 77 products
  modelled"), rather than presenting a subtotal as a total.

## Data and infrastructure

- Supabase (PostgREST + pooler). **PostgREST caps every response at 1000 rows**
  regardless of `.limit()` — page, or do the work in SQL. This has caused three
  separate silent data bugs. Use `readAllByKey` / `forEachKeyPage` in
  `api/_lib/paging.ts`: keyset on a unique column, and a failed page throws.
- The ranking endpoints serve the nightly precompute and nothing else. Do not
  add a compute-in-the-request fallback: `products:all:*` is about ten minutes.
- `= any($1)` inside a SQL function is a parameter, so the planner cannot
  estimate cardinality and falls back to a generic plan. Join against
  `unnest()` instead. (100x on the product RPCs.)
- The REST gateway cuts requests at ~10s. A function-scoped `statement_timeout`
  does not help.
- Trigram indexes match nothing below 3 characters — a short needle needs a
  `text_pattern_ops` btree and a prefix query.
- **Migrations are self-served.** Apply them yourself over
  `SUPABASE_DB_POOLER_URL` (in `.env`), then commit the dated file to
  `migrations/manual/` with the applied date in its header. Do not leave a
  migration for someone else to run.
- ScrapeCreators costs 1 credit per call. `use_ai_as_fallback` costs 10 and is
  never sent.

## Estimation changes are invisible until the nightly precompute

Everything on the products and creators pages is served from `rankings_cache`
and `creator_rankings`, written by `pipeline/precompute-*.ts`. Editing
`api/top-products.ts` changes **nothing** a user sees until that precompute runs
again.

So: after an estimation change, trigger the precompute and verify against the
rebuilt payloads. "The code is right" is not a verification. A recompute over
all combos takes hours — start it early, and do not sit blocked on it.

## Verify before you ask for a merge

- `npm run check` (tsc — covers `client/`, `server/`, `api/` and `pipeline/*.ts`)
  and `npm test` (node:test, `pipeline/*.test.js` and `tests/*.test.ts`). CI runs
  both and the build on every pull request; the Vercel check does not type-check.
- `npm run build`, and boot `npm run dev` and load a page. Port 5000 is taken by
  macOS AirPlay — use `PORT=5099`.
- Curl the endpoint as **both** a free and a paid token. A tier claim without
  two responses next to it is not evidence.
- Check 390px. The app is used on phones; nothing may scroll sideways.
- Screenshots and scratch scripts go in the **scratchpad**, never in the repo.

Report what you measured, not what you expect. If a number surprises you,
measure the server side before blaming it — a laptop's WAN round trip to
Supabase is ~90ms and has already produced one false alarm.

## Working here

- `gh` is at `~/bin/gh`, not on `PATH`. PRs go to `tikbaseio-ai/tikbase`
  against `master`.
- **One task per session.** Open the PR and stop; do not merge, and do not pick
  up the next thing because it looks adjacent.
- Never approve a PR.
- If another session is mid-recompute, treat `pipeline/precompute-*.ts`,
  `api/top-products.ts`, `rankings_cache` and `creator_rankings` as off limits.
- Comments earn their place by explaining *why* — the constraint, the measured
  number, the bug that made the code look like this. Not what the line does.
