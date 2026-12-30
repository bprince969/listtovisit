# Decisions log

Running log of decisions made autonomously during the build, per BUILD_PROMPT.md section 0.

## Environment

- **No Docker on this machine.** `docker-compose.yml` is provided and documents the intended
  production-parity local stack (MySQL 8.4, Redis 7, MinIO, Mailpit) for anyone who has Docker.
  For this build/test session itself, I installed Redis via Homebrew and initialized a native
  Postgres 16 cluster under `.localdata/pg` (port 5544) and Redis under `.localdata/redis` (port
  6390), to avoid colliding with another Postgres already running on the default port 5432 on
  this machine. The local `.env` (gitignored) points at these ports. `docs/local-dev.md` explains
  both paths (Docker, and native Homebrew services) and how to switch between them.
- **Package manager:** npm workspaces (already available, no extra install needed), not pnpm.
- **Node 20+ with native TypeScript tooling via `tsx`** for scripts/dev, `tsc --noEmit` for
  typecheck, esbuild-based bundling not introduced — not needed for an MVP.

## Auth

- **DEFAULT**, per spec section 4: dashboard auth is email magic link, using Mailpit as the local
  dev mailbox (via `docker-compose.yml`) and a `MailProvider` interface so a real transactional
  email service can be swapped in later. In **DEMO_MODE** (default true locally), the magic link
  is also returned directly in the API response and logged, so the dashboard can be exercised
  without a working mailbox.
- Sessions are signed, httpOnly cookies (HMAC-signed with `TOKEN_ENCRYPTION_KEY`-derived secret),
  not JWT — simpler to invalidate, no external library needed.

## Payments

- Razorpay: Subscriptions for plans, Orders for top-ups. Prices and minutes are in
  `packages/core/src/billing.ts`; setup steps in `docs/razorpay-setup.md`. Without keys, payments
  are off, including in DEMO_MODE: nothing pretends to have been paid.
- **Razorpay is the source of truth.** Checkout and webhooks only say which subscription or order
  to look up again, so forged, repeated or out-of-order events can't add minutes.
- **Customers see minutes, never rupees of balance.** The wallet still counts paise internally
  (minutes x the org's per-minute price). `included_paise` is the plan's share: used first, and
  replaced each month. Top-ups don't expire. The full ledger stays in the database for support.
- **WhatsApp messages don't use minutes.** Their estimated cost is still kept on each message row.
- **Changing plan creates a new subscription** that starts when the paid month ends, because
  Razorpay can't edit ones paid by UPI. Moving up charges the difference for the days left as an
  upfront item, and applies at once.
- Customers can't add balance themselves or set their own per-minute price any more. For a manual
  credit use `POST /admin/wallet/topup` with the admin key.
- **Free trial**: 10 minutes at sign-up, then 5 properties, 5 posts, 5 videos and 20 WhatsApp messages
  in total (`FREE_LIMITS`). It also applies after a subscription ends. Leads are never limited. Agencies
  from before this have `organizations.full_access`, which lifts the limits; set it for complimentary
  accounts.
- A call can start with one minute left (it used to need five), so all free minutes are usable. A call
  that runs past the last minute is taken from the next minutes added.
- **Extra users**: Solo is Rs 4,999 for 1 user, up to 4; Agency is Rs 14,999 for 5, up to 50. An extra
  user is Rs 1,999 on Solo and Rs 1,000 on Agency, and adds no calling minutes.
- Teammates are added by email by the owner, up to the number of users paid for.

## Voice / WhatsApp / Meta

- All three are built behind interfaces (`VoiceProvider`, `WhatsAppProvider`, `MetaLeadsProvider`)
  with a `fake` implementation used by default (`DEMO_MODE=true` / missing real credentials) and a
  `sarvam` / `whatsapp-cloud` / `meta-graph` implementation behind config, per spec section 0 and 9.
  Every unverified third-party field/endpoint is marked `// VERIFY:` in code and listed in
  `docs/verify.md`.
- **Lead auto-capture now covers all three ad-driven inbound channels** (ads run on Meta; the
  lead can land as a Lead Ad form submission, a WhatsApp chat, or an Instagram/Facebook DM):
  - A cold inbound WhatsApp message (no lead yet matches the phone) auto-creates a lead
    (`source: WHATSAPP`) via the same `ingestLead` pipeline as Lead Ads/microsite/portal sources,
    rather than being dropped — see `handleInboundTextMessage`
    (`packages/app/src/whatsapp/inbound.ts`). This also fixed a latent bug: the existing-lead
    phone lookup compared Meta's raw `wa_id` (no `+`) against the normalized `+91...` stored on
    `leads.phone`, so it never matched — every real inbound WhatsApp event, not just new ones,
    was being silently dropped.
  - Instagram and Facebook DMs **cannot** be auto-dialed directly — Meta's Messenger/Instagram
    Platform never exposes the DM sender's phone number, by design. Explicit product decision:
    auto-reply once with a "Continue on WhatsApp" button
    (`handleInboundSocialMessage`, `packages/app/src/social/dm-inbound.ts`); once the lead taps
    through and messages the org's WhatsApp number, the path above creates the real, dialable
    lead. A small `social_dm_prompts` table dedupes the prompt to once per sender per 24h.
  - After a call ends, sending the property pack on WhatsApp (`property_pack_v1`, UTILITY
    category) was already built (`packages/app/src/calls/sarvam-handlers.ts`) — unchanged by this
    work, just now reachable from all three entry points instead of only Lead Ads/microsite.

## IST handling

- IST is treated as a fixed UTC+5:30 offset (no DST, per spec section 7.2) via a small date-math
  helper in `@pt/core`, not a timezone library (avoids pulling in `luxon`/`date-fns-tz` for a
  single fixed offset).

## TypeScript module resolution

- All relative imports use an explicit `.ts` extension (not `.js`), with
  `allowImportingTsExtensions: true` + `noEmit: true` in `tsconfig.base.json`. The project never
  runs `tsc` to emit JS — execution is always via `tsx` (scripts, workers, API) or Vite/Vitest
  (tests, Next.js), both of which resolve literal `.ts` imports directly. `drizzle-kit`'s own
  schema loader (`drizzle-kit generate`) does plain Node `require()` resolution on the schema
  file's imports and cannot remap a `.js`-extensioned import to a sibling `.ts` file, so `.js`
  extensions (the usual NodeNext convention) broke `drizzle-kit generate` with
  `Cannot find module './organizations.js'`. Switching every relative import to its literal `.ts`
  extension fixed this and works uniformly across tsx/Vitest/drizzle-kit.

## Testing

- Tests run against the same local MySQL as manual dev/demo use (no separate test database).
  This is fine for this build — tests use randomized org/listing ids and are agnostic to leftover
  rows — but it means `npm test` leaves rows behind in the dev database. A fresh clone following
  `docs/local-dev.md` can run `npm run db:migrate && npm run seed` again at any time to reset to a
  known demo state regardless.

## Post Publish Engine (Milestone 6)

- **No DB table for the 10 templates**: they're a fixed, versioned catalog
  (`packages/app/src/posts/templates.ts`), not user-authored content, so they ship as code and
  are reviewed like any other code change rather than needing a migration + admin UI to edit.
- **One layer spec drives both renderers**: a template's layers (normalized 0..1 coordinates,
  burned-in text/branding/details) are resolved once (`resolve-template.ts`) and handed to both
  the still compositor (sharp) and the slideshow compositor (ffmpeg) — "generate images and a
  video from the same photos and template" falls out of this without extra plumbing.
- **Image compose (`packages/integrations/src/image/compose.ts`) is a plain function, not a
  Provider**: unlike voice/WhatsApp/Meta/mail, it's pure local compute (sharp) with no external
  account — it behaves identically in `DEMO_MODE` and production, so the fake/real split that
  exists for everything else doesn't apply here.
- **Video compose is self-hosted ffmpeg, no paid API**, controlled by its own `VIDEO_LIVE_MODE`
  flag — independent of `DEMO_MODE`, same precedent as `SARVAM_LIVE_MODE` — so real video can be
  turned on without needing real WhatsApp/Meta/S3 credentials too (a fake stub otherwise, since
  ffmpeg encoding is slow and the rest of the pipeline doesn't need it to be real to be tested).
  Spawned as a child process (`ffmpeg` must be on `PATH`), not a library — see
  `docs/local-dev.md`. A non-sensitive `GET /api/config` exposes `videoLiveMode` (and `demoMode`)
  so the dashboard can tell a real render from a stub instead of guessing from unrelated org
  settings.
  - **Ken Burns pan/zoom (`zoompan`) was tried and removed**: measured a ~27x render-duration
    blow-up in testing (`zoompan` bursts `d` output frames per *decoded* input frame, and a
    looped `-loop 1 -t <duration>` image input decodes many duplicate frames at the image2
    demuxer's default rate — the two multiply instead of composing). Shipped without pan/zoom
    (static slides + `xfade` crossfades only) rather than ship that unverified. A real pan/zoom
    effect needs a renderer without this failure mode (e.g. Remotion) — a follow-up, not this
    build.
  - The `xfade` chaining offset math is derived in a comment in `ffmpeg.ts` and was confirmed
    empirically (rendered a known-duration test clip, checked the result with `ffprobe`), not
    copied from an ffmpeg example.
- **Background music**: Meta's own "Sound Collection" (free, licensed for content posted on
  FB/Instagram) is the only source wired up, per explicit product decision — not live trending
  Instagram Reels audio, which is licensed for use inside Instagram only and would expose brokers
  to real copyright risk if re-hosted. There's no API for Sound Collection either: `music_tracks`
  is a small self-hosted table meant to be seeded once from manually-downloaded tracks — empty by
  default, see `docs/verify.md`.
- **99acres/MagicBricks/Housing.com get copy-paste text, not automated posting**: these portals
  have no public self-serve posting API for ordinary brokers (the existing inbound email parser
  in `packages/integrations/src/email/portal-parser.ts` exists for exactly this reason — portal
  integration here is one-directional by necessity). `generatePortalExport` produces title +
  description text and nothing is ever posted automatically.
- **YouTube publishing** (added after the initial milestone): its own Google OAuth exchange
  (`packages/integrations/src/youtube/google-oauth.ts`) and Data API v3 upload
  (`youtube-api.ts`), both fake/real like every other third-party provider. Needed its own
  `encrypted_refresh_token` column on `social_accounts` (Google access tokens expire in ~1h,
  unlike Meta's long-lived Page tokens) — `publishPostChannel` always refreshes right before
  upload rather than tracking expiry timestamps. `post_channels.title` is YouTube-only (its
  video needs a short title distinct from the description, which `caption` doubles as there).
  `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI` default to `""` so existing
  deployments without a Google Cloud project keep working — the real provider is only
  constructed outside `DEMO_MODE`.
- **Generation progress**: `posts.progress` (0-100) is a plain counter updated after each
  image/video step in `generatePostAssets` — purely a UI progress bar, never read for
  control-flow decisions.

## Misc

- Money as integer paise everywhere (bigint in DB via Postgres `bigint`, `number` in TS since
  realistic paise values for this domain stay well under `Number.MAX_SAFE_INTEGER`).
- BullMQ job IDs: colons are replaced with underscores when building job ids from UUIDs/phone
  numbers (UUIDs don't contain colons, but phone-derived ids are sanitized defensively).

## Automatic follow-ups

- Plans live in `packages/core/src/follow-ups.ts`; the lead row holds the plan, the next step and
  when it is due. A worker timer checks every minute (`packages/app/src/follow-ups/run-due.ts`) and
  claims each step with a conditional update, so nothing is sent twice.
- Opt-in per agency (`organizations.auto_follow_ups`) because it spends wallet money. Leads from
  before it was turned on are not picked up.
- One follow-up call per minute across all agencies: Sarvam pay-as-you-go allows 4 simultaneous
  calls, and new enquiries need them more. Raise `MAX_CALLS_PER_RUN` with the Sarvam plan.
- A missed follow-up call is not redialed; the plan moves on. A new enquiry starts a new plan.
- "Call me at 5" is not understood: a callback request is called the next day at the same time.
- Tests share the dev database with workers that may be live, so follow-up tests use unassignable
  phone numbers, far-future dates and delete their rows. Keep it that way.

## MySQL instead of PostgreSQL (2026-12-30)

- Moved because the live server has MySQL. Tested on MySQL 9.3 and MariaDB 13.1; avoid SQL that only
  one of them has (`->>`, `LATERAL`, `ON DUPLICATE ... AS new`). `docs/build-log.md` describes the
  earlier PostgreSQL build.
- MySQL can't return the rows a write touched. Use `insertRows`, `insertIfNew`, `updateRows`,
  `upsertRow` and `deleteRows` from `packages/db/src/write.ts`. Don't use `ON DUPLICATE KEY UPDATE`:
  it also matches other unique columns, and could change another agency's row.
- Rows come back in random order without `orderBy`, because ids are random. Always give one if order
  matters.
- Lock a wallet with `for("update")` before anything else. Cancelled (deadlocked) transactions are
  run again by `createDb`, so a transaction must not do anything outside the database twice.
- All times are UTC; text matching is exact (`utf8mb4_bin`).
