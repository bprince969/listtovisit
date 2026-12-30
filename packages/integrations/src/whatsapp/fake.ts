import { randomUUID } from "node:crypto";
import {
  WhatsAppSendError,
  type CreateTemplateResult,
  type EmbeddedSignupExchangeResult,
  type SendDocumentMessageInput,
  type SendListMessageInput,
  type SendLocationMessageInput,
  type SendMessageResult,
  type SendTemplateMessageInput,
  type SendTextMessageInput,
  type TemplateDefinition,
  type WhatsAppAccountCredentials,
  type WhatsAppBusinessAccountCredentials,
  type WhatsAppProvider
} from "./types.ts";

export interface FakeSentMessage {
  kind: "template" | "document" | "location" | "list" | "text";
  toE164: string;
  waMessageId: string;
  payload: unknown;
}

/**
 * Simulates the WhatsApp Cloud API. A phone number ending in a repeated digit
 * (e.g. +911111111111 — which also happens to fail our own phone validation
 * upstream in practice) is not special-cased here; instead, any lead whose
 * phone equals the sentinel below is treated as "not on WhatsApp" so tests can
 * exercise the 131026 failure path deterministically.
 */
export const FAKE_NOT_ON_WHATSAPP_PHONE = "+910000000001";

export class FakeWhatsAppProvider implements WhatsAppProvider {
  readonly name = "fake";
  readonly sent: FakeSentMessage[] = [];
  readonly registered: Array<{ phoneNumberId: string; pin: string }> = [];

  async sendTemplateMessage(
    _creds: WhatsAppAccountCredentials,
    input: SendTemplateMessageInput
  ): Promise<SendMessageResult> {
    if (input.toE164 === FAKE_NOT_ON_WHATSAPP_PHONE) {
      throw new WhatsAppSendError("Recipient is not a WhatsApp user", "131026");
    }
    const waMessageId = `fake-wamid-${randomUUID()}`;
    this.sent.push({ kind: "template", toE164: input.toE164, waMessageId, payload: input });
    return { waMessageId };
  }

  async sendDocumentMessage(
    _creds: WhatsAppAccountCredentials,
    input: SendDocumentMessageInput
  ): Promise<SendMessageResult> {
    const waMessageId = `fake-wamid-${randomUUID()}`;
    this.sent.push({ kind: "document", toE164: input.toE164, waMessageId, payload: input });
    return { waMessageId };
  }

  async sendLocationMessage(
    _creds: WhatsAppAccountCredentials,
    input: SendLocationMessageInput
  ): Promise<SendMessageResult> {
    const waMessageId = `fake-wamid-${randomUUID()}`;
    this.sent.push({ kind: "location", toE164: input.toE164, waMessageId, payload: input });
    return { waMessageId };
  }

  async sendTextMessage(_creds: WhatsAppAccountCredentials, input: SendTextMessageInput): Promise<SendMessageResult> {
    const waMessageId = `fake-wamid-${randomUUID()}`;
    this.sent.push({ kind: "text", toE164: input.toE164, waMessageId, payload: input });
    return { waMessageId };
  }

  async sendListMessage(_creds: WhatsAppAccountCredentials, input: SendListMessageInput): Promise<SendMessageResult> {
    const waMessageId = `fake-wamid-${randomUUID()}`;
    this.sent.push({ kind: "list", toE164: input.toE164, waMessageId, payload: input });
    return { waMessageId };
  }

  async createTemplates(
    _creds: WhatsAppBusinessAccountCredentials,
    templates: TemplateDefinition[]
  ): Promise<CreateTemplateResult[]> {
    return templates.map((t) => ({ name: t.name, status: "APPROVED", category: t.category }));
  }

  async subscribeToWebhooks(_creds: WhatsAppBusinessAccountCredentials): Promise<void> {}

  async registerPhoneNumber(creds: WhatsAppAccountCredentials, pin: string): Promise<void> {
    this.registered.push({ phoneNumberId: creds.phoneNumberId, pin });
  }

  async getPhoneNumberDisplay(_creds: WhatsAppAccountCredentials): Promise<string> {
    return "+919800000000";
  }

  async exchangeEmbeddedSignupCode(_code: string): Promise<EmbeddedSignupExchangeResult> {
    return {
      wabaId: `fake-waba-${randomUUID()}`,
      phoneNumberId: `fake-phone-${randomUUID()}`,
      displayPhone: "+919800000000",
      accessToken: `fake-access-token-${randomUUID()}`
    };
  }
}
