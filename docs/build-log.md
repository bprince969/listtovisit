# Build log

## Milestone 0: Setup — started 2026-12-23

Plan:
- npm workspaces monorepo: `apps/{api,workers,web}`, `packages/{db,core,integrations,app}`.
- `docker-compose.yml` (Postgres 16, Redis 7, MinIO, Mailpit) for a Docker-based dev stack.
- Since Docker isn't available on this machine, also stood up native Postgres 16 (Homebrew,
  port 5544) and Redis (Homebrew, port 6390) under this project's `.localdata/` so migrations and
  tests can actually run in this session. `.env` (gitignored) points at these; `.env.example`
  documents the Docker-standard ports for everyone else.
- Drizzle ORM schema + first migration for every table in spec section 6.
- Env validation via Zod in `packages/core/src/env.ts`.
- `/healthz` on the API.

Testing plan: `npm run typecheck`, run migrations against the native Postgres, `npm test` for
unit tests on pure `@pt/core` logic.

Result: `@pt/core` built (phone normalization, IST time math, AES-256-GCM crypto + HMAC signing,
money/pulse billing math, outcome→status mapping, Zod env validation, qualification merge) with
29 passing unit tests. `@pt/db` Drizzle schema for all 17 tables generated and migrated cleanly
against the native Postgres instance. Milestone 0 acceptance criteria met (minus `docker compose
up` itself, see docs/verify.md — the native Postgres/Redis stand-in was verified instead).

## Milestone 1: Lead intake — started 2026-12-23

Plan:
- `packages/integrations`: provider interfaces (VoiceProvider, WhatsAppProvider,
  MetaLeadsProvider, MailProvider, StorageProvider, PaymentProvider stub) each with a `fake`
  implementation (used when `DEMO_MODE=true`) and a real implementation behind config
  (Sarvam, WhatsApp Cloud API, Meta Graph API, SMTP/Mailpit, S3/MinIO). WhatsApp template
  builders for the 3 templates. Portal email parser with fixtures for 99acres/MagicBricks/
  Housing.com (text and HTML).
- `packages/app`: `ingestLead()` (spec 7.1) shared by every source, plus the Meta webhook
  verification helper, microsite input validation, and the inbound-email handler.
- `apps/api`: `/healthz`, Meta webhook (`GET/POST /webhooks/meta`), microsite pages
  (`GET /t/:slug`, `POST /public/leads`), inbound email webhook, manual lead endpoint.

Testing plan: unit tests for phone/dedupe/idempotency/DND/cooldown logic in `@pt/app`
(against a real ephemeral Postgres schema, not mocks — this is the one piece of business logic
where hitting real Postgres actually matters, since the uniqueness/idempotency guarantees being
tested are enforced by Postgres constraints), plus the portal-email fixture tests already
passing in `@pt/integrations`.

Result: 41/41 tests passing (`npm test`), `npm run typecheck` clean for every package built so
far. Live-smoke-tested the running API (`tsx --env-file=.env apps/api/src/server.ts`) against the
local Postgres: `GET /healthz`, `GET /t/:slug` (microsite renders the seeded listing),
`POST /admin/leads` (ingests a lead, enqueues a BullMQ dial job, lead status becomes `QUEUED`).
Milestone 1 acceptance criteria met.

## Milestone 2: Calling — started 2026-12-23

Plan:
- `packages/app`: wallet ledger (`placeHold`/`settleHold`/`releaseHold`/`debit`/`credit`, all
  `SELECT ... FOR UPDATE` + idempotent ledger writes per spec 7.6), the dial-call service, the
  Sarvam on-start/tools/on-end handlers, post-call processing with outcome mapping.
- `apps/workers`: dial worker (calling-hours deferral, holds, watchdogs, retries), call-watchdog
  worker, post-call worker — all BullMQ, consuming the queues `@pt/app` defines.
- `apps/api`: `/sarvam/on-start`, `/sarvam/tools/send-property-pack`,
  `/sarvam/tools/book-site-visit`, `/sarvam/tools/mark-do-not-call`, `/sarvam/on-end`, all behind
  the `SARVAM_TOOL_TOKEN` bearer check.

Testing plan: unit tests for the wallet ledger's concurrency-safety and idempotency, and an
end-to-end test exactly matching spec 4's Milestone 2 acceptance flow: lead → dial → on-start →
property pack → invalid visit time → valid visit → on-end → lead HOT, correct charge, hold
released, idempotent re-processing, night-time deferral, unanswered-call retry — all against the
fake voice/WhatsApp providers and the real Postgres/Redis.

Result: 58/58 tests passing, all packages typecheck clean. Live-smoke-tested the full stack
(`tsx apps/api/src/server.ts` + `tsx apps/workers/src/main.ts` against local Postgres/Redis):
topped up a wallet (confirmed "topping up re-queues it" — a previously `DIAL_BLOCKED` lead was
immediately re-enqueued), submitted a lead via `/admin/leads`, and watched it move
`QUEUED → DIALING → IN_CALL → HOT_SITE_VISIT_BOOKED` through the demo call simulator (a
DEMO_MODE-only helper in `apps/workers` that plays on-start/pack/book-visit/on-end against the
fake Sarvam provider, since nothing else will call our own webhooks without a real Sarvam
account). Charge computed correctly (182s → 4 pulses × ₹6 = ₹24 = 2400 paise). Without a
connected WhatsApp account, the property pack send and the visit/manager messages fail cleanly
with "No WhatsApp account connected" and the call/lead still complete correctly; with a
(fake-token) WhatsApp account connected, all 3 messages (property pack, visit confirmation,
manager alert) send successfully. Milestone 2 acceptance criteria met.

## Milestone 3: WhatsApp — started 2026-12-23

Plan:
- `packages/integrations`: dynamic quick-reply button payload support in `sendTemplateMessage`
  (`PACK_MORE:<leadId>` / `SEND_LOCATION:<leadId>`, per spec 7.5 — Meta's Cloud API lets a send
  override a template's quick-reply payload per message), and a WhatsApp webhook parser
  (inbound messages, status updates, template status updates).
- `packages/app`: `connectWhatsAppAccount` (Embedded Signup exchange + 3 templates),
  `processQueuedWhatsappMessage` (rebuilds template params from lead/call/visit/listing
  context for VISIT_CONFIRMATION/MANAGER_ALERT — PROPERTY_PACK sends synchronously during the
  call instead, already built in Milestone 2), and inbound handlers: status updates, template
  status updates, and quick-reply taps (opens the 24h service window → sends the brochure
  document + location pin as free-form messages, debiting the wallet for each).
- `apps/api`: `/admin/whatsapp/connect`, `/admin/meta/pages` + `/admin/meta/lead-forms`
  (Page/form→listing mapping — obtaining the Page access token itself is a standard Meta Page
  connect flow, out of scope to reimplement; see docs/verify.md), `/webhooks/whatsapp`
  (signature-verified, same `X-Hub-Signature-256` scheme as the Lead Ads webhook).

Testing plan: end-to-end tests against the fake WhatsApp provider — connect creates all 3
templates with correct names, send-queued rebuilds the right template name/params/dynamic
button payload and debits the wallet, a quick-reply tap sends both the brochure and the
location pin and debits twice, and inbound status-update webhooks correctly update message
status (including a failure with an error reason).

Result: 62/62 tests passing, all packages typecheck clean.

## Milestone 4: Dashboard — started 2026-12-23

Plan:
- `packages/app`: magic-link auth (`requestMagicLink`/`consumeMagicLink`, signed session
  tokens), membership/role helpers.
- `apps/api`: a session-cookie plugin and an org-role guard, then the dashboard's own REST API
  under `/api/*` — auth (request-link/callback/logout/me), leads (list/detail/dnd/redial),
  visits (list/status update), listings (list/create/update), wallet (balance/ledger/topup),
  WhatsApp status + session-authenticated connect, Meta Page/lead-form mapping, org settings,
  and a simple analytics funnel query.
- `apps/web`: a Next.js (App Router) dashboard — login (magic link, with the link shown directly
  in DEMO_MODE), a `Shell` layout with nav + org switcher, Leads Kanban (polls every 4s), lead
  detail (timeline, calls, transcript, qualification, visits, WhatsApp messages, DND/redial
  actions), site visits (grouped by day, status dropdown), listings (list + create form),
  integrations (WhatsApp connect, Facebook Page/form mapping, inbound email address),
  analytics (funnel by source, call stats), wallet (balance/held, ledger, top-up form gated to
  OWNER/ADMIN), settings (hours, persona, closing manager, price).
- `next.config.mjs` rewrites `/api/*` to the Fastify API server-side, so the browser sees
  everything as same-origin (`localhost:3000`) and the session cookie's implicit domain lines
  up with later fetches — see docs/decisions.md for why the magic link itself must point at the
  dashboard's own origin rather than the API's.

Testing plan: typecheck, then a full manual smoke test through the real HTTP stack (API +
workers + Next.js dev server all running): request a magic link, follow it with a cookie jar,
confirm `/api/auth/me` returns the user/org/membership, then exercise every dashboard endpoint
through the Next.js proxy (leads, listings create, WhatsApp connect, wallet top-up, settings
update) and confirm a real lead moves all the way to `HOT_SITE_VISIT_BOOKED` and is visible
through the dashboard API throughout.

Result: all workspaces typecheck clean (`npm run typecheck`), 62/62 unit/e2e tests still pass.
Live smoke test: magic-link sign-in worked end to end (cookie set on the dashboard's own origin
via the Next.js rewrite, `/api/auth/me` returned the right user/org). Created a listing,
connected WhatsApp (fake provider) and topped up the wallet, all through the dashboard's proxied
API. Submitted a microsite lead for a freshly-created org — it correctly stayed `QUEUED`
because it arrived at 21:44 IST, past that org's default 21:00 calling-window end (this is
correct deferral behaviour, not a bug); after widening the calling window via Settings and
topping up again (which re-queues deferred/blocked leads), the same lead moved all the way to
`HOT_SITE_VISIT_BOOKED` and was visible live through `/api/orgs/:orgId/leads`. Milestone 4
acceptance criteria met.

## Milestone 5: Hardening — started 2026-12-23

Plan:
- A unique constraint on `memberships(user_id, org_id)` (missing from the original Milestone 0
  schema — needed for idempotent upserts) — added, migrated.
- `scripts/seed.ts`: one demo org, one listing, a connected (fake) WhatsApp account, a funded
  wallet, and one lead in every status on the lead state machine. Made properly idempotent
  (deterministic phone numbers and ledger refs, an application-level existence check for the
  one site visit) after catching it duplicating data on reruns during testing.
- A global Fastify error handler + `unhandledRejection`/`uncaughtException` handlers in both
  the API and the workers process, each a named hook point for wiring a real error-tracking
  service later. Fastify's own per-request `reqId` (already present via its pino logger) gives
  request correlation for free; rate limiting was already in place from Milestone 1 (global
  100/min, tighter limits on the public microsite form and magic-link requests).
- `docs/sarvam-agent-setup.md`, `docs/compliance.md`, `docs/local-dev.md`.

Testing plan: full `npm test` + `npm run typecheck` run, then the actual Definition-of-Done
flow from a clean start: `npm run db:migrate`, `npm run seed`, `npm run dev`, then sign in as
the seeded demo user and confirm every lead status is visible.

Result: 62/62 tests passing, all 7 workspaces typecheck clean. `npm run dev` starts the API,
workers and dashboard together cleanly. Seed script confirmed idempotent (reran it three times;
verified no duplicate leads/credits/visits after the fix). Signed in as `demo@proptech-os.test`
via a real magic-link round trip through the running stack and confirmed all 11 lead statuses
are visible in the dashboard's API. This is also the final milestone — see the end-of-build
report for the full summary, go-live checklist, and known limitations.

## Milestone 6: Post Publish Engine — started 2026-12-25

Plan: a listing-photo → ready-to-publish content pipeline upstream of lead generation. Upload
4-10 photos, pick one of 10 ready-made templates, customize on-screen text/branding/which listing
details show, generate a carousel image set and an optional slideshow video from the same photos
and template, publish to Instagram/Facebook, or export copy-paste-ready text for 99acres /
MagicBricks / Housing.com (no public posting API exists for those). See `docs/decisions.md` for
the design decisions (why templates aren't a DB table, why image compose isn't a Provider but
video compose is, the zoompan bug found and removed, the Meta Sound Collection-only music
decision, YouTube deferred).

- `packages/db`: `posts`, `post_customizations`, `post_assets`, `post_channels`,
  `post_portal_exports`, `social_accounts`, `music_tracks` tables; branding fields added to
  `organizations` (logo, brand color, agent display name/phone, tagline).
- `packages/integrations`: `image/compose.ts` (sharp-based still renderer, burns in text/branding/
  details layers from a resolved layer spec — plain function, not a Provider, since it's pure
  local compute with no external account); `video/ffmpeg.ts` (self-hosted ffmpeg slideshow
  renderer, `fake`/`real` like the other third-party-ish providers) + `video/fake.ts`;
  `social/meta-graph.ts` (Facebook Page + Instagram Graph API publish) + `social/fake.ts`.
- `packages/app/src/posts/`: the 10 template definitions (layer specs), template resolution
  (listing/org/customization → concrete layers), caption/portal-export text generation (with a
  RERA line), post creation, photo upload, customization/channel updates, the generation
  orchestrator (renders both deliverables from one template + photo set), the publish
  orchestrator, portal export.
- `packages/app/src/queues`: `generate-post-assets` and `publish-post-channel` BullMQ queues/jobs.
- `apps/workers`: handlers for both new queues, `generatePostAssets` at concurrency 2 so a slow
  video render doesn't starve FB/IG publishes.
- `apps/api`: `/api/post-templates`, full `/api/orgs/:orgId/posts/*` CRUD + multipart photo
  upload + customize + channels + generate + publish + portal-export, `/api/orgs/:orgId/social-accounts`,
  `/api/music-tracks`; org branding fields added to the existing settings endpoint.
- `apps/web`: a new "Posts" section — list + create (listing/template picker), and a per-post
  editor (photo upload/reorder, an approximate live preview of the template's layers, on-screen
  text/branding/details customization, channel toggles with per-channel captions, generate/publish
  actions with status polling, portal-export copy buttons).

Testing plan: an e2e test (`packages/app/src/posts/post-flow.e2e.test.ts`) against real Postgres
with the fake storage/video/social providers but the **real** sharp compose pipeline (deliberately
not faked, since the hand-written SVG/compositing logic is the part worth verifying) — create →
upload 6 real JPEGs → customize → generate (asserts the right count of processed images per aspect
ratio, and a video asset) → publish to both channels → portal export. Separately, verified the
real ffmpeg renderer directly (outside the main suite, since it needs the `ffmpeg` binary and is
slow): found and fixed a real bug this way — `zoompan` Ken Burns combined with a looped
multi-frame image input produced an 11.8s-intended clip that actually rendered at **315 seconds**
(~27x). Removed `zoompan`, re-verified via `ffprobe` that both a silent render and a render with a
synthetic music track (`ffmpeg -f lavfi sine=...`) land on exactly the intended duration.

Result: 69/69 tests passing (62 previous + 7 new), all 7 workspaces typecheck clean, `next build`
compiles the two new web routes with no bundler errors (confirmed `@pt/core` wasn't pulled into
the client bundle — it has a `node:crypto` import that Next's client webpack config can't
polyfill, so the web page duplicates the one money-formatting helper it needs instead of
importing the package). Live-smoke-tested the full HTTP flow against the running stack (API +
workers + real Postgres/Redis, `DEMO_MODE=true`): signed in via magic link, created a post against
the seeded demo listing, uploaded 5 real JPEGs via multipart, customized text/details and enabled
video, generated (16 assets: 5 source + 10 processed stills across both aspect ratios + 1 video),
connected fake Facebook/Instagram accounts, enabled both channels, published (both reached
`PUBLISHED` with a fake external post id), and generated a 99acres portal export (correct title,
RERA number, amenities, contact line). No browser was available in this environment to click
through the editor UI itself — see `docs/verify.md` for what that leaves unverified.

## Agent listing site

- Public pages, rendered by the API: `/s/:orgSlug` (everything an agent has available) and
  `/t/:slug` (one property). Code in `apps/api/src/site` and `routes/microsite.ts`.
- "Get a call" posts to `/public/leads`, which goes through `ingestLead` like every other source, so
  the voice agent rings the buyer subject to calling hours, DND, the 6-hour repeat rule and wallet
  balance. The org is taken from the listing or site, never from the form.
- Sold is `listings.sold_at` plus `active = false`, so the voice agent and WhatsApp stop offering it.
  The `/t/` link keeps working and shows "Sold"; a call from there carries no property.
- Visits are in `listing_views`, one row per visit (30-minute window), keyed by a random cookie.
  `lead_id` is filled only after an enquiry or a personal link. WhatsApp property details, including
  the approved template's button, send `/t/<slug>--<leadId>`, which redirects to `?r=<leadId>`. The
  button's base address is unchanged, so the template needs no new approval.
- The newest generated video for a property plays on its page (`listings/listing-video.ts`) until it
  is sold. It is a rendered file, so after a price change it has to be generated again.
  `?preview=1` (the dashboard's "View page") is not counted.
- Dashboard: `/listings`, `/listings/new`, `/listings/:id` (who looked), `/listings/:id/edit`.
- Clickable mockup: `docs/mockups/listing-site.html`.

## Sign-up

- A new email signs in to `/welcome` and names its agency; `POST /api/orgs` creates it with them as
  OWNER. New users used to be made OWNER of the first org in the database. One agency per person, and
  there is no way to invite a colleague yet.
- `demoLink` (DEMO_MODE) is returned only to requests from this machine, because the API is also
  reachable through the public tunnel.
- New agencies start with an empty wallet, so calls wait for a top-up and the buyer isn't told
  "in a moment". Top-ups are still self-service and take no payment.

## Text on generated photos and video

`packages/core/src/slide-layout.ts` decides where text goes, for both the renderer and the post
editor's preview. It draws each text as large as fits (up to twice the template's `fontSize`), puts
stacked layers on one panel sized to the text, and keeps badges clear of panels. Files made before
this keep the old look until they are generated again.
