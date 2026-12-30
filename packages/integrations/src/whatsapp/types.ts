export type TemplateCategory = "UTILITY" | "MARKETING" | "AUTHENTICATION";
export type TemplateStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface WhatsAppAccountCredentials {
  phoneNumberId: string;
  accessToken: string;
}

/** Templates belong to the WhatsApp Business Account, not to an individual phone number. */
export interface WhatsAppBusinessAccountCredentials {
  wabaId: string;
  accessToken: string;
}

export interface UrlButtonParam {
  /** 0-based index of the button within the template, in template-definition order. */
  index: number;
  /** Replaces {{1}} in the button's URL. */
  text: string;
}

export interface ButtonPayloadOverride {
  /** 0-based index of the button within the template, in template-definition order. */
  index: number;
  payload: string;
}

export interface SendTemplateMessageInput {
  toE164: string;
  templateName: string;
  languageCode: string;
  bodyParams: string[];
  /** Overrides a quick-reply button's payload for this send (spec 7.5: `PACK_MORE:<leadId>`). */
  buttonPayloads?: ButtonPayloadOverride[];
  /** Required by Meta for every URL button whose URL contains a variable. */
  urlButtonParams?: UrlButtonParam[];
}

export interface SendDocumentMessageInput {
  toE164: string;
  documentUrl: string;
  filename: string;
  caption?: string;
}

export interface SendLocationMessageInput {
  toE164: string;
  latitude: number;
  longitude: number;
  name: string;
  address: string;
}

export interface SendTextMessageInput {
  toE164: string;
  body: string;
  /** Up to 3 quick-reply buttons with titles of at most 20 characters; the id comes back when tapped. */
  buttons?: Array<{ id: string; title: string }>;
}

export interface SendListMessageInput {
  toE164: string;
  body: string;
  /** Label of the button that opens the list. */
  buttonText: string;
  rows: Array<{ id: string; title: string; description?: string }>;
}

export interface SendMessageResult {
  waMessageId: string;
}

export class WhatsAppSendError extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = "WhatsAppSendError";
  }
}

export interface TemplateDefinition {
  name: string;
  category: TemplateCategory;
  language: string;
  components: unknown;
}

export interface CreateTemplateResult {
  name: string;
  status: TemplateStatus;
  category: TemplateCategory;
}

export interface EmbeddedSignupExchangeResult {
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string;
  accessToken: string;
}

/**
 * Carried alongside the `code` from the JS SDK's `WA_EMBEDDED_SIGNUP` postMessage event (a
 * separate channel from the FB.login code callback) — lets the token exchange use the WABA/
 * phone IDs Meta handed back directly instead of guessing them from `debug_token`.
 */
export interface EmbeddedSignupSessionInfo {
  wabaId: string;
  phoneNumberId: string;
}

/**
 * Wraps the WhatsApp Cloud API. Each broker connects their own number via Meta Embedded
 * Signup (spec section 3), so every call takes that broker's credentials explicitly rather
 * than reading a single global token.
 */
export interface WhatsAppProvider {
  readonly name: string;
  sendTemplateMessage(
    creds: WhatsAppAccountCredentials,
    input: SendTemplateMessageInput
  ): Promise<SendMessageResult>;
  sendDocumentMessage(
    creds: WhatsAppAccountCredentials,
    input: SendDocumentMessageInput
  ): Promise<SendMessageResult>;
  sendLocationMessage(
    creds: WhatsAppAccountCredentials,
    input: SendLocationMessageInput
  ): Promise<SendMessageResult>;
  /** Only deliverable within 24 hours of the buyer's last message. */
  sendTextMessage(creds: WhatsAppAccountCredentials, input: SendTextMessageInput): Promise<SendMessageResult>;
  /** Only deliverable within 24 hours of the buyer's last message. */
  sendListMessage(creds: WhatsAppAccountCredentials, input: SendListMessageInput): Promise<SendMessageResult>;
  createTemplates(creds: WhatsAppBusinessAccountCredentials, templates: TemplateDefinition[]): Promise<CreateTemplateResult[]>;
  /** Without this, Meta accepts the webhook config but never delivers this account's messages to it. */
  subscribeToWebhooks(creds: WhatsAppBusinessAccountCredentials): Promise<void>;
  /**
   * Activates the number on Cloud API; until then it can't send or receive. Does nothing if the
   * number is already active. `pin` becomes its two-step verification PIN, or must match the
   * existing one.
   */
  registerPhoneNumber(creds: WhatsAppAccountCredentials, pin: string): Promise<void>;
  /** Used by the manual-token connect fallback, which already has a phoneNumberId and only needs the display number. */
  getPhoneNumberDisplay(creds: WhatsAppAccountCredentials): Promise<string>;
  exchangeEmbeddedSignupCode(
    code: string,
    sessionInfo?: EmbeddedSignupSessionInfo,
    redirectUri?: string
  ): Promise<EmbeddedSignupExchangeResult>;
}
