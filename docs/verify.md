# Things to verify / fill in before going live

Everything below is either a guess at a third-party API shape, or a real credential/account this
build intentionally does not create. Each is isolated behind one function/config value marked
`// VERIFY:` in code.

## Sarvam Voice Agents

- [ ] `SARVAM_VOICE_API_BASE` and `SARVAM_OUTBOUND_CALL_PATH` — the real outbound-call trigger
      endpoint is only shown in Sarvam's dashboard ("Deploy with Code → Trigger outbound calls").
      See `packages/integrations/src/voice/sarvam.ts`, function `buildOutboundCallRequest`.
- [ ] Exact request/response JSON shape for triggering a call (what field carries the phone
      number, which field is `externalRef`/`call_ref`, how `variables` are passed).
- [ ] Exact shape of `on_start` / `on_end` hook payloads Sarvam POSTs to us, and the `@` variable
      names available (`interaction_id`, `user_identifier`, call length format). We built against
      the formats described in the build prompt (section 7.3) but Sarvam's dashboard is the source
      of truth — reconcile `apps/api/src/routes/sarvam.ts` against it.
- [ ] `SARVAM_API_KEY`, `SARVAM_AGENT_ID`, `SARVAM_NUMBER_GROUP_ID`, `SARVAM_TOOL_TOKEN` — real
      values from a Sarvam account + a rented number via Vobiz.
- [ ] Configure the actual agent, prompt, variables, tools and hooks in Sarvam's dashboard per
      `docs/sarvam-agent-setup.md`.

## Meta (WhatsApp Cloud API + Lead Ads)

- [ ] `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`,
      `META_EMBEDDED_SIGNUP_CONFIG_ID` — real values from a Meta developer app with WhatsApp
      Business + Lead Ads products added.
- [ ] Embedded Signup flow exact exchange (`code` → token) — see
      `packages/integrations/src/whatsapp/meta-embedded-signup.ts`.
- [ ] Connecting a number registers it (`POST /{phone-number-id}/register`) unless Meta reports its
      `status` as `CONNECTED`. The two-step PIN is derived from the phone number ID and
      `TOKEN_ENCRYPTION_KEY` (`derivePin`), so changing that key changes the PIN. Confirm with a
      real new number.
- [ ] Connecting a Facebook Page subscribes it to `leadgen` and `messages`
      (`POST /{page-id}/subscribed_apps`). Both fields must also be subscribed on the app itself in
      the Meta App dashboard. Meta's lead webhook guide also lists `ads_management`, which
      `META_OAUTH_SCOPES` doesn't request; check whether leads arrive without it.
- [ ] Pages connected before this was added must be reconnected once to be subscribed.
- [ ] WhatsApp template creation payload and the real category Meta assigns at review time (we
      request UTILITY; Meta may recategorize to MARKETING, which changes pricing — code tracks
      category from webhooks but the actual approved copy must pass Meta's review).
- [ ] Real pricing for WhatsApp conversations (`WA_UTILITY_PRICE_PAISE`, `WA_MARKETING_PRICE_PAISE`
      are placeholder numbers) — check Meta's current India conversation pricing.
- [ ] Meta Lead Ads `leadgen` webhook payload and Graph API `GET /{leadgen_id}` response field
      names — see `packages/integrations/src/meta/graph-client.ts`.
- [x] Obtaining a Facebook Page's lead-access token, and a linked Instagram Business account's
      publishing access, is now a real OAuth flow — `GET /api/orgs/:orgId/meta/oauth/start` →
      Meta's consent screen → `GET /meta/oauth/callback` → `packages/app/src/social/meta-oauth-connect.ts`.
      The callback saves nothing: the dashboard finishes with `POST .../meta/oauth/finalize`, and only
      for the signed-in person who started, so nobody can get someone else's Page onto their agency.
      One grant populates `meta_pages` (Lead Ads), and `social_accounts` for both `META_PAGE` and
      `INSTAGRAM` (post publishing + the DM-handoff lookup in `dm-inbound.ts`). The old paste-a-token
      endpoints (`POST /admin/meta/pages`, `POST /api/orgs/:orgId/social-accounts`) remain as a
      manual fallback.
      - [ ] **Still needed before any outside user can use this**: register a Meta Developer App
        with "Facebook Login for Business" added, add `${PUBLIC_BASE_URL}/meta/oauth/callback` as
        a "Valid OAuth Redirect URI", and request the scopes in `META_OAUTH_SCOPES`
        (`packages/integrations/src/meta/oauth.ts`). `leads_retrieval` and
        `instagram_content_publish` are Advanced Access — they only work for the app's own
        Admins/Developers/Testers until Meta approves App Review + Business Verification.
      - [ ] The exact `/me/accounts?fields=...instagram_business_account{id,username}` response
        shape, and whether the Page access token it returns is long-lived when exchanged with a
        long-lived user token (per Meta's docs it should be), are unverified against a real app —
        see the VERIFY comment in `packages/integrations/src/meta/oauth.ts`.
- [ ] WhatsApp Cloud API webhook payload shapes (inbound messages, status updates, template
      status updates) — see `packages/integrations/src/whatsapp/webhook.ts`. Built from Meta's
      public docs, not verified against a real WABA's actual webhook deliveries.
- [ ] Per-message quick-reply button payload override (`components: [{type:"button", sub_type:
      "quick_reply", index, parameters:[{type:"payload", payload}]}]`) — used in
      `packages/integrations/src/whatsapp/cloud-api.ts` to send `PACK_MORE:<leadId>` /
      `SEND_LOCATION:<leadId>`. Confirm this against a real send before going live.
- [ ] `handleInboundButtonReply` is not idempotent against a webhook retry of the same quick-reply
      tap (no dedup by the inbound message's own `wa_message_id` yet) — a retried webhook could
      send the brochure/location twice and double-debit. Low risk (Meta retries are rare) but
      worth hardening before scale.
- [ ] A cold inbound WhatsApp message (no lead yet matches the phone) now auto-creates a lead —
      see `handleInboundTextMessage` in `packages/app/src/whatsapp/inbound.ts`. The `contacts[].
      profile.name` and per-message `referral` (Click-to-WhatsApp ad attribution) shapes it reads
      are built from Meta's public docs, not confirmed against a real WABA delivery.
- [ ] You must add a `messages` field subscription for the relevant Page/WABA/Instagram product
      in the Meta App dashboard for inbound DMs/messages to actually reach these webhooks at all
      — subscribing to `leadgen` alone (as this build's existing setup instructions cover) will
      not deliver them.

## Instagram & Facebook DMs (hand off to WhatsApp)

- [ ] Product decision: Instagram and Facebook Messenger never expose the DM sender's phone
      number via the Graph API, so a DM lead can't be auto-dialed directly the way a Meta Lead
      Ad or WhatsApp message can. Instead, `handleInboundSocialMessage`
      (`packages/app/src/social/dm-inbound.ts`) auto-replies once with a "Continue on WhatsApp"
      button deep-linking to `wa.me/<org's WhatsApp number>` — if the lead taps it and messages
      the business's WhatsApp number, the WhatsApp cold-inbound path above creates the real,
      dialable lead.
- [ ] The Messenger/Instagram `messaging` webhook shape (`extractSocialMessagingEvents` in
      `packages/integrations/src/social/messaging-webhook.ts`) and the Send API button-template
      request shape (`MetaGraphSocialMessagingProvider.sendWhatsAppHandoff` in
      `packages/integrations/src/social/meta-graph.ts`) are both built from Meta's public
      Messenger/Instagram Platform docs, not confirmed against a real Page/Instagram delivery or
      send.
- [ ] Resolving which org owns an inbound DM reuses existing connections: `meta_pages.page_id`
      for Facebook, `social_accounts` (provider `INSTAGRAM`) for Instagram — the same tables the
      Lead Ads and post-publishing flows already populate, so no new "connect" endpoint was
      added. If an org has never connected that Page/Instagram account for those existing flows,
      its DMs are silently ignored (`handled: false`) rather than erroring.
- [ ] The dedup table `social_dm_prompts` limits the handoff prompt to once per
      (org, platform, sender) per 24h, so a lead sending several DMs in a row doesn't get spammed
      — adjust `PROMPT_COOLDOWN_MS` in `dm-inbound.ts` if a different window is wanted.

## Portal lead emails (99acres / MagicBricks / Housing.com / others)

- [ ] The parser in `packages/integrations/src/email/portal-parser.ts` is built from guessed
      patterns (sender domain → portal, label-based "Name:", "Mobile:", "Project:" extraction for
      text and simple HTML table scraping). **No real sample emails were available during this
      build.** Before going live, capture real inbound emails from each portal and add them as
      fixtures under `packages/integrations/src/email/__fixtures__/`, then adjust the parser.
- [ ] Actual inbound email ingestion mechanism — this build exposes
      `POST /webhooks/inbound-email` expecting `{to, from, subject, text, html, messageId}` plus a
      shared-secret header (`X-Inbound-Secret`). You need an actual forwarding/parsing service
      (e.g. an email-receiving provider via SES/Mailgun inbound routes, or a Zapier/Make email
      parser) configured to call this endpoint in that shape — none exists yet.

## Payments

- [ ] No payment gateway is integrated (per `docs/decisions.md`). `PaymentProvider` in
      `packages/integrations/src/payment/types.ts` has no real implementation. Wire up Razorpay
      (or similar) before accepting real top-ups from brokers.

## Post Publish Engine (Instagram / Facebook / portal export)

- [ ] `packages/integrations/src/social/meta-graph.ts` (Facebook Page photo/feed posting,
      Instagram Content Publishing API container → publish flow) is built from Meta's public
      Graph API docs, **not confirmed against a real Page or Instagram Business account**. Same
      status as the existing Lead Ads/WhatsApp Graph API code — verify the exact request/response
      shapes before relying on it, especially the multi-photo Facebook `attached_media` flow and
      the Instagram carousel `children` flow.
- [ ] Same for video: `publishFacebookVideo` (`/{page}/videos` with `file_url`) and `publishInstagramReel`
      (`media_type=REELS` container, polled until `FINISHED`, then published). Try one MP4 and one iPhone MOV.
- [x] Obtaining a Facebook Page access token with `pages_manage_posts` and an Instagram Business
      Account id/token is now the same OAuth flow described under "Meta (WhatsApp Cloud API +
      Lead Ads)" above — `POST /api/orgs/:orgId/social-accounts` (pre-obtained token pasted in)
      remains only as the manual/advanced fallback in the Integrations page UI.
- [ ] Portal title-length limits in `packages/app/src/posts/content-text.ts`
      (`TITLE_MAX_LENGTH`) are reasonable guesses, not confirmed against each portal's current
      listing-submission form.
- [ ] `music_tracks` is empty by default — there's no API to populate it (Meta's Sound Collection
      has no public download endpoint). Before using the slideshow video's music picker for real,
      manually download a small curated set of tracks from Facebook's Sound Collection, upload
      them via `StorageProvider`, and insert rows (title, moodTag, fileUrl, allowedChannels).
      Confirm the license covers your actual use (FB/Instagram content only, not YouTube or a
      portal export) before picking a track for a video bound for anywhere else.
- [ ] The ffmpeg slideshow renderer (`packages/integrations/src/video/ffmpeg.ts`) ships without
      Ken Burns pan/zoom — see `docs/decisions.md` for why (`zoompan` measured a ~27x duration
      blow-up with a looped multi-frame input). The `xfade` crossfade math was verified
      empirically (rendered + `ffprobe`'d a known-duration test clip) but only for the "fade"
      transition and equal/unequal slide durations up to 4 slides — spot-check with your actual
      slide counts/durations before relying on it at the 10-photo limit.
- [ ] `packages/integrations/src/youtube/google-oauth.ts` (code->token exchange, token refresh,
      fetching the connected channel) and `youtube-api.ts` (video upload) are built from Google's
      public OAuth2/YouTube Data API v3 docs, **not confirmed against a real Google Cloud
      project**. The upload uses the simple single-request "multipart" method, not the chunked
      resumable protocol Google recommends for larger/flakier uploads — fine for this build's
      short slideshow clips, worth revisiting if videos get longer.
      `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI` need a real Google Cloud
      OAuth consent screen set up (with the YouTube Data API v3 enabled) before going live; in
      `DEMO_MODE` none of this is needed (fake OAuth/upload providers).
- [ ] The Post Publish Engine's web UI (`apps/web/app/posts/`) was exercised end-to-end via
      `curl` against the real running stack (multipart photo upload, customize, generate,
      publish, portal export) and `next build` was confirmed to compile cleanly, but — same
      caveat as the rest of the dashboard — no real browser was available in this environment to
      click through the editor UI, confirm the live preview actually lines up with the real
      sharp/ffmpeg render, or check responsiveness. Open it in a browser before considering the UI
      itself done.

## Known gaps in this build (not third-party guesses — just not built yet)

- [ ] **Listing photo/brochure upload UI**: `StorageProvider` (fake + real S3/MinIO) exists in
      `packages/integrations/src/storage/`, but no multipart-upload API route or dashboard UI is
      wired to it yet. Today, `photoUrls`/`brochureUrl`/`tourUrl` on a listing are plain URL
      fields (settable via the API; the dashboard's "New listing" form doesn't expose them). Add
      an upload route (`POST /api/orgs/:orgId/listings/:id/photos`, multipart) and a file input
      in the listings UI before relying on this for real photo uploads.
- [ ] **Site visits as a day-grouped list, not a calendar widget** — `apps/web/app/visits/page.tsx`
      groups by day and lets you change status, but there's no month/week calendar view.
- [ ] **Dashboard UI itself was verified via `curl` against the real running stack (API, workers,
      Next.js dev server, Postgres, Redis), not a real browser** — this environment had no
      browser available to click through the pages visually. Every page returned 200 and every
      API call it makes was exercised directly and confirmed correct, but things like layout,
      responsiveness on an actual phone screen, and client-side error states were not visually
      verified. Open it in a real browser and click through before considering the UI itself
      done.

## Infra / ops

- [ ] This build/test session had no Docker available, so Postgres/Redis were run natively via
      Homebrew for local verification instead of `docker compose up`. The compose file itself is
      untested end-to-end on this machine — verify `docker compose up` on a machine with Docker
      before relying on it.
- [ ] TRAI compliance (DND registry integration, calling-hours rules, consent requirements) needs
      actual legal sign-off — see `docs/compliance.md`. No real DND registry lookup is integrated;
      only an internal `dnd_numbers` table populated by `mark-do-not-call` and manual entry.
- [ ] S3 in production (`S3_ENDPOINT` etc.) — currently pointed at local MinIO; swap to real AWS
      S3 (ap-south-1) credentials and bucket policy before go-live.
- [ ] Email magic-link delivery in production needs a real transactional email provider behind
      `MailProvider` (currently only a `ConsoleMailProvider` / Mailpit-SMTP implementation).

## Automatic follow-ups

- [ ] `follow_up_v1` (MARKETING) is approved by Meta, and its two buttons reach
      `handleInboundButtonReply` as `CALL_ME:` / `NOT_INTERESTED:`.
- [ ] Declare `previous_call` on the Sarvam agent, publish it, then set `SARVAM_SEND_PREVIOUS_CALL=true`
      and make one real follow-up call.
- [ ] Outcome detection from Sarvam's summary defaults to "interested" (`classifyOutcomeFromSummary`),
      so unclear calls also get follow-ups. Check a few real summaries.

## Razorpay

- [ ] In test mode: subscribe, renew, upgrade, downgrade, cancel and top up (docs/razorpay-setup.md).
- [ ] An upgrade's upfront charge must not count in `paid_count`; if it does, the new month's minutes
      are added early (`syncSubscription`).
- [ ] How auto-debit behaves above Rs 15,000 (Agency with 6 or more users): banks may ask the customer to approve each one.
- [ ] GST: prices include it; arrange GST invoices once registered.
- [ ] A real call from a second rented number, and what happens when a buyer calls that number back
      (Sarvam needs an inbound deployment for it).
