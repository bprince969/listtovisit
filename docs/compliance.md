# Compliance notes

This is a list of what the code does and does not handle around consent, calling rules and data
protection — not legal advice. **Get legal sign-off before calling real numbers in production.**
In particular, India's TRAI rules on commercial/promotional calls, registered telemarketer
number series, and the National Do Not Call (NDNC) registry are not implemented here and need a
compliance review before go-live.

## What this build does

- **Consent is captured and stored** for every lead: a timestamp (`leads.consent_at`) and the
  exact text shown/read to the buyer (`leads.consent_text`). The microsite's consent checkbox
  text is: *"I agree to receive a call (which may be from an AI assistant and recorded) and
  WhatsApp messages about this property."*
- **The agent discloses it is an AI and that the call is recorded** as the first thing it says,
  per the system prompt in `docs/sarvam-agent-setup.md` — this is instructed behavior (in
  Sarvam's configuration), not something our backend can enforce on the audio itself.
- **DND is respected**: an internal `dnd_numbers` table (per org) is checked before every
  auto-dial, and `mark-do-not-call` / `POST /api/orgs/:orgId/leads/:leadId/dnd` add to it
  immediately. This is **our own internal list only** — it is not a lookup against TRAI's
  NDNC registry, which is a separate, real compliance requirement (see below).
- **Calling hours and visit hours are enforced** per org (`09:00–21:00` / `09:00–19:00` IST by
  default, configurable in Settings) — a lead outside calling hours is deferred, never dialed
  immediately.
- **Retry limits are enforced**: at most 4 dial attempts per lead, with increasing backoff
  (15 min, 2h, next day), after which the lead is marked `UNREACHABLE` and not retried further
  automatically.
- **Automatic follow-ups are off by default** and bounded: at most one AI call and two WhatsApp
  messages after the first conversation, only within calling hours, never to a DND number, and not
  more than 14 days after the last contact. "Not interested" ends them; replying STOP to any
  WhatsApp message adds the number to the internal DND list. The follow-up message is submitted as
  a MARKETING template, which needs the buyer's opt-in.
- **Broker WhatsApp/Sarvam tokens are encrypted at rest** (AES-256-GCM, via
  `TOKEN_ENCRYPTION_KEY`) — see `packages/core/src/crypto.ts`.
- **Every webhook is signature/token-verified**: Meta's `X-Hub-Signature-256` (shared by the
  Lead Ads and WhatsApp webhooks), the inbound-email shared secret, and a bearer token on every
  Sarvam tool/hook endpoint.
- **Transcripts are not written to general request logs** — they're stored on the `calls` row
  and only ever returned to an authenticated, org-scoped dashboard request; Fastify's own
  request logger never logs response bodies.
- **Tokens are never logged in full** — only encrypted ciphertext is persisted, and the fake
  providers used in `DEMO_MODE` never touch a real token at all.

- **Post captions and portal exports append a RERA line** (`packages/app/src/posts/content-text.ts`)
  — the listing's RERA number if set, else a generic "available on request" line — since India's
  RERA rules require advertisements to carry it where one exists. This is the one disclosure line,
  not a review of the full advertising-disclosure rules (project website link, QR code, etc.) —
  see below.

## What still needs legal/compliance work before going live

- **TRAI / telemarketing rules**: using a registered telemarketer number series, honoring the
  national NDNC registry (distinct from our internal `dnd_numbers` table), and whatever specific
  rules apply to AI-voice outbound calls specifically. Not implemented — needs real legal
  guidance for the broker's jurisdiction and registration status.
- **WhatsApp Business Policy**: all 3 templates are requested as UTILITY category; Meta's
  review may reclassify one as MARKETING (which has different consent/opt-out requirements and
  pricing) — review actual approved categories before relying on them at scale.
- **Recording consent and retention**: call recordings are stored (recording URL only, not the
  audio bytes themselves, in this build) with no automatic deletion/retention policy — decide a
  retention period and whether per-state/per-use-case recording-consent rules apply.
- **Data residency**: production is intended for `ap-south-1` (Mumbai) per the spec, but this
  build's infra config doesn't itself enforce that a deployment stays there — that's an
  infrastructure/deployment-time decision, not something the application code can guarantee.
- **RERA advertising disclosure**: only a one-line RERA number/disclaimer is appended to
  generated post captions and portal exports (see above) — the full set of state RERA
  advertising-disclosure requirements (e.g. linking the project's RERA website/QR code) is not
  reviewed here and needs real legal guidance per state before relying on it.
- **Background music licensing (Post Publish Engine)**: the slideshow video's music picker is
  meant to be populated only from Meta's Sound Collection (free, licensed for FB/Instagram
  business content) — see `docs/decisions.md` and `docs/verify.md`. This is not enforced in code;
  whoever populates `music_tracks` is responsible for only adding tracks actually sourced that
  way, and for not reusing an FB/Instagram-licensed track for a YouTube upload or a portal export
  once those exist.
