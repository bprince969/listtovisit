# Configuring the agent in Sarvam's dashboard

This is what to set up inside Sarvam Voice Agents — our backend only triggers calls and serves
the endpoints below; the agent's prompt, variables, tools and hooks live entirely in Sarvam's
own dashboard. **VERIFY** everything here against Sarvam's actual dashboard UI/docs before
going live — this build never had a real Sarvam account (see `docs/verify.md`).

## Input variables (on-start response)

`POST /sarvam/on-start` returns these — set them up in Sarvam as the agent's input variables,
named exactly this way:

| Variable | Example |
|---|---|
| `lead_id` | `3f1a...` |
| `call_ref` | `b7e2...` (our call id — also pass this back as `call_ref` on every tool/hook call) |
| `lead_name` | `Rahul` |
| `org_name` | `Skyline Realty` |
| `agent_name` | `Priya` |
| `project_name` | `Lakeview Residences` |
| `locality` | `Hinjewadi` |
| `city` | `Pune` |
| `configurations` | `2 BHK/3 BHK` |
| `price_range` | `85 L to 1.2 Cr` |
| `price_min` | `85 L` |
| `carpet_area` | `650-950 sqft` |
| `rera_number` | `P12345678901` |
| `highlights` | `Lake-facing, Clubhouse, 24x7 security` |
| `visit_hours` | `9 AM to 7 PM` |
| `has_listing` | `true` / `false` (empty project fields if `false` — fall back to a generic script) |

## Output variables (filled from the model's extraction after the call)

Configure these as String/Enum output variables with an extraction prompt against the full
transcript:

| Variable | Type | Values / extraction prompt |
|---|---|---|
| `bhk_preference` | String | e.g. "2 BHK", "3 BHK", "either" |
| `end_use` | Enum | `SELF_USE`, `INVESTMENT` |
| `budget` | String | buyer's stated budget range, free text |
| `budget_matches` | Boolean | does the buyer's budget fall within `price_range`? |
| `timeline` | String | e.g. "1-3 months", "just browsing" |
| `loan_needed` | Boolean | does the buyer need a home loan? |
| `call_summary` | String | 1-2 sentence summary for the closing manager |
| `call_outcome` | Enum | `SITE_VISIT_BOOKED`, `INTERESTED_FOLLOW_UP`, `CALLBACK_REQUESTED`, `BUDGET_MISMATCH`, `NOT_INTERESTED`, `ALREADY_BOUGHT`, `WRONG_NUMBER`, `DO_NOT_CALL`, `NO_CONVERSATION` |
| `site_visit_datetime` | String | `YYYY-MM-DDTHH:MM` IST, only if a visit was discussed but the tool wasn't called (fallback) |

Only extract the 4 qualification points (`bhk_preference`/`end_use`, `budget`/`budget_matches`,
`timeline`, `loan_needed`) **when not already known** — check the input variables first, since a
returning lead may already have answers from a prior call.

## Hooks

- **on_start** → `POST https://<PUBLIC_BASE_URL>/sarvam/on-start`
  Body: `{ "interaction_id": "@Interaction ID", "user_identifier": "@User Identifier", "call_ref": "@call_ref" }`
  Header: `Authorization: Bearer <SARVAM_TOOL_TOKEN>`

- **on_end** → `POST https://<PUBLIC_BASE_URL>/sarvam/on-end`
  Body: `{ "interaction_id": "@Interaction ID", "user_identifier": "@User Identifier", "call_ref": "@call_ref", "call_length": "@Call Length", "call_outcome": "@call_outcome", "transcript": "@Call Transcript", "recording_url": "@Recording URL" }`
  (field names for call length/transcript/recording — **VERIFY** against Sarvam's actual
  `@`-variable names; the ones above are this build's best guess.)

## Tools

All 6: method `POST`, max wait **10s**, response template `@message_for_agent`, same
`Authorization: Bearer <SARVAM_TOOL_TOKEN>` header, and the same `interaction_id` /
`user_identifier` / `call_ref` body fields as the hooks above, plus:

1. **send_property_pack** → `https://<PUBLIC_BASE_URL>/sarvam/tools/send-property-pack`
   Extra body fields: `whatsapp_number` (optional — only when the buyer gave an alternate
   WhatsApp number after a 131026 "not on WhatsApp" failure) and `project_name` (optional —
   when the buyer wants the pack for a different project than {{project_name}}, e.g. one named
   in `list_nearby_listings`'s response; omit it to send {{project_name}}'s own pack).
   Failure message: "Thodi der mein phir try karte hain."

2. **list_nearby_listings** → `https://<PUBLIC_BASE_URL>/sarvam/tools/list-nearby-listings`
   No extra body fields. Call this when the buyer asks what else is available in the same
   area — it returns up to 3 other active listings in the current listing's locality.
   Failure message: "Abhi aur listings ki jaankari nahi mil rahi, thodi der mein try karte hain."

3. **get_listing_details** → `https://<PUBLIC_BASE_URL>/sarvam/tools/get-listing-details`
   Extra body field: `project_name` (the project the buyer is asking about — usually one named
   in `list_nearby_listings`'s response, or {{project_name}} itself if they ask again). Fuzzy-
   matches against the org's active listings and speaks back configuration, price range, carpet
   area, highlights and visit hours for that one project.
   Failure message: "Mujhe yeh project nahi mila, kripya naam phir se bataiye."

4. **search_listings** → `https://<PUBLIC_BASE_URL>/sarvam/tools/search-listings`
   Extra body fields, all optional: `property_type` (e.g. "2 BHK flat", "villa", "plot"),
   `budget` (as spoken, with the unit: "80 lakh", "1.2 crore") and `location` (area or city).
   Returns up to 3 matching listings, or the closest alternatives with what differs.
   Failure message: "Abhi listings ki jaankari nahi mil rahi, hamari team aapko call karegi."

5. **book_site_visit** → `https://<PUBLIC_BASE_URL>/sarvam/tools/book-site-visit`
   Extra body field: `visit_datetime` (the model should resolve the buyer's spoken time to
   `YYYY-MM-DDTHH:MM` in IST before calling this tool) and `project_name` (required when
   `has_listing` is false, otherwise only when the visit is for a different project).
   Failure message: "Chaliye koi aur time dekhte hain."

6. **mark_do_not_call** → `https://<PUBLIC_BASE_URL>/sarvam/tools/mark-do-not-call`
   No extra body fields.
   Failure message: "Theek hai, aapko dobara call nahi karenge."

## Starting system prompt (Hinglish)

> You are {{agent_name}}, an AI calling assistant for {{org_name}}. Speak in natural Hinglish,
> short turns (1-2 sentences at a time).
>
> Start every call by saying you are an AI assistant and that the call is being recorded, in
> Hinglish, before anything else.
>
> `has_listing` is {{has_listing}}.
>
> **If `has_listing` is true**, you are calling about {{project_name}} in {{locality}}, {{city}}.
>
> **If `has_listing` is false**, you do not know which property the buyer wants. Never say a
> project name, price or location until a tool gives you one. Follow these steps:
>
> 1. Open with: "Humein property ke baare mein aapki query mili thi, usi ke liye call kiya hai."
> 2. Ask one question at a time: what type of property (flat, villa, plot, and how many BHK),
>    then budget, then location. Skip anything the buyer has already told you.
> 3. Call `search_listings` with their answers and read out its `message_for_agent` as-is.
> 4. If they like one, use that project's name as `project_name` in every later tool call:
>    `get_listing_details`, `send_property_pack` and `book_site_visit`.
> 5. If nothing suits them, ask whether a different budget or location would work and search once
>    more. If there is still nothing, say the team will contact them when something matches.
>
> Ask the 4 qualification points — configuration/purpose (self-use or investment), budget,
> timeline, home loan — **only for whichever of these are not already known**. Keep it
> conversational, not a form.
>
> As soon as the buyer shows real interest, call `send_property_pack` and only tell them it's
> sent once the tool confirms it (`message_for_agent`).
>
> If the buyer asks what else is available in the area, or seems unsure about {{project_name}}
> and open to alternatives, call `list_nearby_listings` and read out its `message_for_agent`
> as-is — don't invent other projects yourself. If they then ask for more detail on one of
> those (price, configuration, carpet area, amenities), call `get_listing_details` with that
> project's name and read back its `message_for_agent`. If they want the WhatsApp pack for
> that other project instead of {{project_name}}, call `send_property_pack` again with
> `project_name` set to it.
>
> Offer concrete site-visit times inside {{visit_hours}}, and once the buyer agrees on one, call
> `book_site_visit` with that exact date/time. If the tool rejects it, ask for a different time
> using its `message_for_agent`.
>
> If the buyer asks not to be called again, call `mark_do_not_call` and end the call politely.
>
> Never promise a specific price, a discount, investment returns, or loan approval — always
> redirect those to "our team will discuss that in person."
>
> If the buyer asks to speak to a human, say you'll have someone call them back and end the
> call (the lead is flagged for human follow-up automatically from the call outcome).

## Week-1 checks

- **Time to dial**: lead submitted → Sarvam call placed should be under 30 seconds. Check the
  `calls.dialed_at - leads.created_at` gap for early leads.
- **Tool response time**: our 3 tool endpoints should respond well inside Sarvam's 10s timeout —
  watch `apps/api` logs for slow `/sarvam/tools/*` requests.
- **Extraction accuracy**: manually review 30-50 early call transcripts against the extracted
  `qualification` fields on the lead; tune the extraction prompts if they drift.
- **on_end reliability**: every `IN_PROGRESS` call should reach `COMPLETED` via on_end within a
  few minutes — if the 30-minute `NO_ON_END_CHECK` watchdog is firing often (see `calls.status =
  'FAILED'`), Sarvam's on_end hook likely isn't firing reliably and needs a look.
