import { z } from "zod";

// z.coerce.boolean() turns the string "false" into true, which once placed real calls with live mode "off".
function booleanFlag(defaultValue: boolean) {
  return z
    .enum(["true", "false"])
    .default(defaultValue ? "true" : "false")
    .transform((value) => value === "true");
}

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  // On a server where only the web app should be reachable from outside, set this to 127.0.0.1.
  HOST: z.string().min(1).default("0.0.0.0"),
  PUBLIC_BASE_URL: z.string().url(),
  // Separate from PUBLIC_BASE_URL (the API's own origin, used for the microsite and WhatsApp
  // URL buttons): this is the Next.js dashboard's origin, used only for magic-link auth so the
  // session cookie's implicit domain matches the origin the browser actually navigates to —
  // see docs/decisions.md. On one domain (the web app passes public paths on to the API, see
  // apps/web/next.config.mjs) both are the same address.
  WEB_PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ADMIN_API_KEY: z.string().min(8),
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  DEMO_MODE: booleanFlag(true),
  // Independent of DEMO_MODE: lets voice calls go out through the real Sarvam API while
  // WhatsApp/Meta/mail/storage stay on fakes, for a live-call test without a full go-live.
  SARVAM_LIVE_MODE: booleanFlag(false),
  // Independent of DEMO_MODE: lets the Post Publish Engine render real slideshow videos via the
  // local `ffmpeg` binary (packages/integrations/src/video/ffmpeg.ts) while everything else
  // (WhatsApp/Meta/mail/storage) stays on fakes. Requires ffmpeg on PATH — see docs/local-dev.md.
  VIDEO_LIVE_MODE: booleanFlag(false),
  // Independent of DEMO_MODE: lets WhatsApp Embedded Signup and message sending go out through
  // the real Cloud API (a real test number, real templates, real sends to your own phone) while
  // mail/storage/Meta Lead Ads/social publish stay on fakes — so the rest of the demo walkthrough
  // (microsite → auto-dial → fake call → booked visit) still runs unchanged, just with a real
  // WhatsApp send at the end. See docs/local-dev.md.
  WHATSAPP_LIVE_MODE: booleanFlag(false),

  SARVAM_API_KEY: z.string().min(1),
  SARVAM_API_BASE: z.string().url().default("https://apps.sarvam.ai"),
  SARVAM_ORG_ID: z.string().min(1),
  SARVAM_WORKSPACE_ID: z.string().min(1),
  SARVAM_APP_ID: z.string().min(1),
  SARVAM_APP_VERSION: z.coerce.number().int().positive(),
  // Needs an agent version that declares the `property_details` and `today` variables.
  SARVAM_SEND_PROPERTY_DETAILS: booleanFlag(false),
  SARVAM_SEND_PREVIOUS_CALL: booleanFlag(false),
  SARVAM_CONNECTION_ID: z.string().min(1),
  SARVAM_AGENT_PHONE_NUMBER: z.string().min(1),
  SARVAM_TOOL_TOKEN: z.string().min(1),

  META_APP_ID: z.string().min(1),
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),
  META_GRAPH_VERSION: z.string().min(1),
  META_EMBEDDED_SIGNUP_CONFIG_ID: z.string().min(1),
  WA_TEMPLATE_LANGUAGE: z.string().min(1),

  // Google OAuth for YouTube publishing — optional (defaults to "") so existing deployments
  // without a Google Cloud project configured keep working; the real provider is only
  // constructed when DEMO_MODE=false, and connectYoutubeAccount checks these are set before
  // using them (see packages/app/src/posts/youtube-connect.ts).
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  GOOGLE_REDIRECT_URI: z.string().default(""),

  // Sign-in emails. Once SMTP_HOST is set they are really sent, whatever DEMO_MODE says. Port 465
  // is encrypted from the start; other ports must upgrade to encryption when a user is set.
  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().default(""),
  SMTP_PASSWORD: z.string().default(""),
  SMTP_FROM: z.string().default(""),

  INBOUND_EMAIL_SECRET: z.string().min(1),
  INBOUND_EMAIL_DOMAIN: z.string().min(1),

  // Payments stay off until both keys are set. Test keys (rzp_test_…) take no real money.
  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),

  DEFAULT_VOICE_PRICE_PAISE_PER_MIN: z.coerce.number().int().positive(),
  WA_UTILITY_PRICE_PAISE: z.coerce.number().int().positive(),
  WA_MARKETING_PRICE_PAISE: z.coerce.number().int().positive(),
  CALL_HOLD_MINUTES: z.coerce.number().int().positive(),

  S3_ENDPOINT: z.string().url(),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1)
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests only: clears the cached env so a fresh object can be parsed. */
export function __resetEnvCacheForTests(): void {
  cached = null;
}
