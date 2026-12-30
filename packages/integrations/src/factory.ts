import type { Env } from "@pt/core";
import { RazorpayPaymentProvider } from "./payment/razorpay.ts";
import type { PaymentProvider } from "./payment/types.ts";
import { FakeVoiceProvider } from "./voice/fake.ts";
import { SarvamVoiceProvider } from "./voice/sarvam.ts";
import type { VoiceProvider } from "./voice/types.ts";
import { FakeWhatsAppProvider } from "./whatsapp/fake.ts";
import { WhatsAppCloudApiProvider } from "./whatsapp/cloud-api.ts";
import type { WhatsAppProvider } from "./whatsapp/types.ts";
import { FakeMetaLeadsProvider, FakeMetaOAuthProvider } from "./meta/fake.ts";
import { MetaGraphLeadsProvider } from "./meta/graph-client.ts";
import type { MetaLeadsProvider } from "./meta/types.ts";
import { MetaGraphOAuthProvider } from "./meta/oauth.ts";
import type { MetaOAuthProvider } from "./meta/oauth.ts";
import { ConsoleMailProvider } from "./mail/console.ts";
import { SmtpMailProvider } from "./mail/smtp.ts";
import type { MailProvider } from "./mail/types.ts";
import { FakeStorageProvider } from "./storage/fake.ts";
import { S3StorageProvider } from "./storage/s3.ts";
import type { StorageProvider } from "./storage/types.ts";
import { FakeVideoComposeProvider } from "./video/fake.ts";
import { FfmpegVideoComposeProvider } from "./video/ffmpeg.ts";
import type { VideoComposeProvider } from "./video/types.ts";
import { FakeSocialPublishProvider, FakeSocialMessagingProvider } from "./social/fake.ts";
import { MetaGraphSocialPublishProvider, MetaGraphSocialMessagingProvider } from "./social/meta-graph.ts";
import type { SocialPublishProvider, SocialMessagingProvider } from "./social/types.ts";
import { FakeYouTubeOAuthProvider, FakeYouTubePublishProvider } from "./youtube/fake.ts";
import { GoogleYouTubeOAuthProvider } from "./youtube/google-oauth.ts";
import { YouTubeDataApiPublishProvider } from "./youtube/youtube-api.ts";
import type { YouTubeOAuthProvider, YouTubePublishProvider } from "./youtube/types.ts";

export interface Providers {
  voice: VoiceProvider;
  whatsapp: WhatsAppProvider;
  metaLeads: MetaLeadsProvider;
  metaOAuth: MetaOAuthProvider;
  mail: MailProvider;
  storage: StorageProvider;
  videoCompose: VideoComposeProvider;
  socialPublish: SocialPublishProvider;
  socialMessaging: SocialMessagingProvider;
  youtubeOAuth: YouTubeOAuthProvider;
  youtubePublish: YouTubePublishProvider;
  /** Null until Razorpay keys are set, even in DEMO_MODE: nothing may pretend to have been paid. */
  payment: PaymentProvider | null;
}

/**
 * DEMO_MODE (default true) wires fakes for Meta Lead Ads/mail/storage/social publish/YouTube, so
 * the whole product runs end to end with zero real credentials, per BUILD_PROMPT.md section 0 and
 * the "demo mode" requirement in section 12. Voice, video and WhatsApp are each controlled by
 * their own independent `*_LIVE_MODE` flag instead, so e.g. a real WhatsApp send can go out to a
 * real test number while Meta Lead Ads/mail/storage (which need real credentials this
 * environment doesn't have) stay fake — see docs/local-dev.md.
 */
export function buildProviders(env: Env): Providers {
  const voice: VoiceProvider = env.SARVAM_LIVE_MODE
    ? new SarvamVoiceProvider({
        apiKey: env.SARVAM_API_KEY,
        apiBase: env.SARVAM_API_BASE,
        orgId: env.SARVAM_ORG_ID,
        workspaceId: env.SARVAM_WORKSPACE_ID,
        appId: env.SARVAM_APP_ID,
        appVersion: env.SARVAM_APP_VERSION,
        connectionId: env.SARVAM_CONNECTION_ID,
        agentPhoneNumber: env.SARVAM_AGENT_PHONE_NUMBER,
        toolToken: env.SARVAM_TOOL_TOKEN,
        sendPropertyDetails: env.SARVAM_SEND_PROPERTY_DETAILS,
        sendPreviousCall: env.SARVAM_SEND_PREVIOUS_CALL,
        publicBaseUrl: env.PUBLIC_BASE_URL
      })
    : new FakeVoiceProvider();

  const videoCompose: VideoComposeProvider = env.VIDEO_LIVE_MODE ? new FfmpegVideoComposeProvider() : new FakeVideoComposeProvider();

  const whatsapp: WhatsAppProvider = env.WHATSAPP_LIVE_MODE
    ? new WhatsAppCloudApiProvider({
        graphVersion: env.META_GRAPH_VERSION,
        appId: env.META_APP_ID,
        appSecret: env.META_APP_SECRET
      })
    : new FakeWhatsAppProvider();

  const payment = env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET ? new RazorpayPaymentProvider({ keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET }) : null;

  const smtp = env.SMTP_HOST
    ? new SmtpMailProvider({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, password: env.SMTP_PASSWORD, from: env.SMTP_FROM || env.SMTP_USER })
    : null;

  if (env.DEMO_MODE) {
    return {
      voice,
      whatsapp,
      metaLeads: new FakeMetaLeadsProvider(),
      metaOAuth: new FakeMetaOAuthProvider(),
      mail: smtp ?? new ConsoleMailProvider(),
      storage: new FakeStorageProvider(),
      videoCompose,
      socialPublish: new FakeSocialPublishProvider(),
      socialMessaging: new FakeSocialMessagingProvider(),
      youtubeOAuth: new FakeYouTubeOAuthProvider(),
      youtubePublish: new FakeYouTubePublishProvider(),
      payment
    };
  }

  return {
    voice,
    whatsapp,
    metaLeads: new MetaGraphLeadsProvider({ graphVersion: env.META_GRAPH_VERSION }),
    metaOAuth: new MetaGraphOAuthProvider({
      appId: env.META_APP_ID,
      appSecret: env.META_APP_SECRET,
      graphVersion: env.META_GRAPH_VERSION,
      redirectUri: `${env.PUBLIC_BASE_URL}/meta/oauth/callback`
    }),
    mail: smtp ?? new SmtpMailProvider({ host: "localhost", port: 1025, from: "no-reply@proptech-os.test" }),
    storage: new S3StorageProvider({
      endpoint: env.S3_ENDPOINT,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY
    }),
    videoCompose,
    socialPublish: new MetaGraphSocialPublishProvider({ graphVersion: env.META_GRAPH_VERSION }),
    socialMessaging: new MetaGraphSocialMessagingProvider({ graphVersion: env.META_GRAPH_VERSION }),
    youtubeOAuth: new GoogleYouTubeOAuthProvider({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI
    }),
    youtubePublish: new YouTubeDataApiPublishProvider(),
    payment
  };
}
