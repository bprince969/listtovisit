# Local development

## 1. Prerequisites

- Node.js 20+ (built and tested on Node 24).
- Either **Docker** (recommended — matches `docker-compose.yml`) **or** MySQL 8 (or MariaDB
  10.6+) + Redis installed natively (e.g. via Homebrew: `brew install mysql redis`). This build itself
  was developed and tested with the native path, since the build machine had no Docker — both
  work identically from the app's point of view.
- **ffmpeg** on `PATH` (e.g. `brew install ffmpeg`) — only needed for the Post Publish Engine's
  slideshow video rendering (`packages/integrations/src/video/ffmpeg.ts`), and only outside
  `DEMO_MODE` (which uses a fake video provider so tests/demo don't need ffmpeg installed).

## 2. First-time setup

```bash
npm install
cp .env.example .env
```

Edit `.env`:
- If using Docker, leave `DATABASE_URL` / `REDIS_URL` as the `.env.example` defaults (they point
  at the standard `mysql:3306` / `redis:6379` from `docker-compose.yml`).
- If running MySQL/Redis natively instead, point `DATABASE_URL` / `REDIS_URL` at whatever
  host/port you started them on.
- `TOKEN_ENCRYPTION_KEY` must be a base64-encoded 32-byte key. Generate one with:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- Leave `DEMO_MODE=true` to run everything (voice, WhatsApp, Meta Lead Ads) against fakes, with
  no real credentials. Every other `SARVAM_*` / `META_*` value can stay as the placeholder from
  `.env.example` while `DEMO_MODE=true` — they're only read when you flip it to `false`.

### Start the datastores

**Docker:**
```bash
docker compose up -d
```

**Native (what this build used):** start MySQL and Redis however you normally would. On the original
build machine MySQL has its own data in `.localdata/mysql` on port 3307, apart from the MySQL on
3306. Start it with `npm run db:start:local`. Otherwise create a database and user yourself, then make sure `DATABASE_URL`/`REDIS_URL` in `.env` point at
them. If you also want MinIO (S3) and Mailpit locally without Docker, you can skip them —
`DEMO_MODE` uses in-memory fakes for storage and email instead.

### Migrate and seed

```bash
npm run db:migrate
npm run seed
```

The seed script creates one demo org ("Skyline Realty (Demo)"), one listing, a connected (fake)
WhatsApp account, a funded wallet, and one lead in every status on the lead state machine. It's
idempotent — rerun it any time to reset to the same known demo state.

### Run everything

```bash
npm run dev
```

This starts the API (`:4000`), the BullMQ workers, and the Next.js dashboard (`:3000`) together.
Open **http://localhost:3000/login**, enter the seeded email (`demo@proptech-os.test`) — since
`DEMO_MODE=true`, the sign-in link is shown directly on the page (no real mailbox needed).

### Run the tests

```bash
npm test          # unit + end-to-end tests, against the same MySQL/Redis as above
npm run typecheck # across every package/app
```

## 3. Seeing the whole loop work

1. Sign in to the dashboard, open **Listings**, and copy a listing's microsite link
   (`/t/<slug>`), or use the seeded one printed by `npm run seed`.
2. Open that link in a new tab (it's served directly by the API on `:4000`, not the dashboard)
   and submit the lead form.
3. Within a couple of seconds the lead appears in the dashboard's **Leads** Kanban as `QUEUED`,
   then (if it's within the org's calling hours — check **Settings**) `DIALING`.
4. Because `DEMO_MODE=true` wires a fake voice provider, a small simulator in `apps/workers`
   (see `apps/workers/src/jobs/demo-simulator.ts`) plays the on-start → property-pack →
   book-visit → on-end sequence against our own `/sarvam/*` endpoints, the same way the real
   Sarvam platform would. Watch the lead move to `IN_CALL` and then `HOT_SITE_VISIT_BOOKED`,
   with a transcript-free but fully populated call record, a booked site visit, and (fake)
   WhatsApp messages — all visible on the lead's detail page.
5. If the wallet runs low, **Wallet → top up** — this also immediately re-queues any lead that
   had been `DIAL_BLOCKED` for insufficient balance.

## 4. Real WhatsApp test (lightest path — keeps everything else on fakes)

Lets you connect a real WhatsApp number and receive real messages on your own phone, while
leads/calls/storage/mail/Meta Lead Ads all keep running exactly as in the DEMO_MODE walkthrough
above (section 3) — only WhatsApp itself goes real.

1. **Tunnel.** Install [ngrok](https://ngrok.com), then `ngrok http 4000`. Note the `https://...`
   URL it gives you.
2. **Create a Meta Developer App** at [developers.facebook.com](https://developers.facebook.com)
   (My Apps → Create App → "Other" → "Business"):
   - Add Product → **WhatsApp** → Set up. This auto-provisions a free test WhatsApp Business
     Account and a free test phone number — no real number of yours needed.
   - On the WhatsApp → API Setup page, under "To", add your own phone number as a recipient and
     verify it with the OTP WhatsApp sends you. A test number can only message recipients added
     here (up to 5).
   - Under WhatsApp → Configuration → Embedded Signup, create a configuration and note its ID.
   - Under App settings → Basic, copy the **App ID** and **App Secret**.
3. Edit your local `.env` directly (never paste secrets into a chat/PR):
   - `PUBLIC_BASE_URL=https://<your-ngrok-domain>`
   - `WHATSAPP_LIVE_MODE=true` (leave `DEMO_MODE=true` — this is what keeps everything else fake)
   - `META_APP_ID=<from step 2>`, `META_APP_SECRET=<from step 2>`
   - `META_EMBEDDED_SIGNUP_CONFIG_ID=<from step 2>`
   - `META_GRAPH_VERSION` can stay at the `.env.example` default unless Meta's console shows a
     newer version.
4. Restart `npm run dev` (env is read once at process start). Sign in to the dashboard, open
   **Integrations**, and click **"Connect WhatsApp (Embedded Signup)"** — this now opens Meta's
   real popup (`apps/web/lib/facebook-sdk.ts`) instead of the one-click demo shortcut. Complete it
   against the test number from step 2.
5. Trigger a real send the same way the demo walkthrough already does: submit a lead through a
   listing's microsite link using your own phone number. The lead auto-dials, the
   (still-fake) call simulator plays through to a booked visit, and the resulting WhatsApp
   template send now goes out for real — check your phone, and `whatsapp_messages` in the DB for
   the delivery status Meta's webhook reports back.
6. Facebook/Instagram Lead Ads and post publishing are separate from WhatsApP's live-mode flag —
   see section 5 below if you also want those real.

## 5. Going further: a real Sarvam call + real Facebook/Instagram

This needs real accounts across the board and is the full go-live configuration, not just a
WhatsApp test.

1. Set `.env`:
   - `DEMO_MODE=false` (this flips Meta Lead Ads, mail, storage, and social publish to real all
     at once — make sure MinIO and Mailpit are actually running, e.g. `docker compose up -d`, or
     magic-link login and photo uploads will break).
   - Fill in real `SARVAM_*`, `S3_*` values (see `docs/verify.md`).
2. **Configure Sarvam.** In Sarvam's dashboard, create the agent/prompt/variables/tools/hooks
   exactly as described in `docs/sarvam-agent-setup.md`, pointing its on-start/on-end hooks and
   its 3 tools at `https://<your-tunnel-domain>/sarvam/...`.
3. **Add Facebook Login for Business** to the same Meta app from section 4, under Settings add
   `https://<your-tunnel-domain>/meta/oauth/callback` as a **Valid OAuth Redirect URI** — it must
   match `PUBLIC_BASE_URL` exactly (scheme + host, no trailing slash). Add yourself (and anyone
   else testing) as an **Admin, Developer, or Tester** under App Roles — `leads_retrieval` and
   `instagram_content_publish` only work for those roles until Meta approves App Review +
   Business Verification, see `docs/verify.md`.
4. **Connect Facebook/Instagram** via the Integrations page's "Connect with Facebook" button —
   this runs the real OAuth flow (`packages/app/src/social/meta-oauth-connect.ts`) and populates
   Lead Ads, Facebook/Instagram post publishing, and the DM handoff all from one grant. Then map a
   lead form to a listing in the same card.
5. **Make a real test call to your own phone**: add your own number as a lead (via the
   microsite, or `POST /admin/leads` with `ADMIN_API_KEY`), make sure your org's wallet has a
   balance, and watch the dial worker place the real call via Sarvam.
6. Watch `apps/api`'s logs for incoming `/sarvam/*` requests and `apps/workers`'s logs for the
   dial/post-call jobs, to debug anything that doesn't fire as expected.

`WEB_PUBLIC_BASE_URL` stays `http://localhost:3000` in this setup — only the API side (where
Sarvam/Meta/WhatsApp actually call back into your machine) needs the tunnel; the dashboard
itself is for you, not for them.
