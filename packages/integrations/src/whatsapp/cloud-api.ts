import {
  WhatsAppSendError,
  type CreateTemplateResult,
  type EmbeddedSignupExchangeResult,
  type EmbeddedSignupSessionInfo,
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

const PIN_MISMATCH_CODE = "133005";

export interface WhatsAppCloudApiConfig {
  graphVersion: string;
  appId: string;
  appSecret: string;
}

async function graphFetch(path: string, accessToken: string, init: RequestInit = {}) {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers ?? {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // VERIFY: real Graph API error shape — see https://developers.facebook.com/docs/whatsapp
    const code = String((body as { error?: { code?: number } }).error?.code ?? "UNKNOWN");
    const error = (body as { error?: { message?: string; error_user_msg?: string; error_data?: { details?: string } } }).error;
    const detail = error?.error_user_msg ?? error?.error_data?.details;
    const message = [error?.message ?? "WhatsApp request failed", detail].filter(Boolean).join(" - ");
    throw new WhatsAppSendError(message, code);
  }
  return body as Record<string, unknown>;
}

export class WhatsAppCloudApiProvider implements WhatsAppProvider {
  readonly name = "whatsapp-cloud";

  constructor(private readonly config: WhatsAppCloudApiConfig) {}

  private graphBase() {
    return `https://graph.facebook.com/${this.config.graphVersion}`;
  }

  async sendTemplateMessage(
    creds: WhatsAppAccountCredentials,
    input: SendTemplateMessageInput
  ): Promise<SendMessageResult> {
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/messages`, creds.accessToken, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.toE164.replace("+", ""),
        type: "template",
        template: {
          name: input.templateName,
          language: { code: input.languageCode },
          components: [
            {
              type: "body",
              parameters: input.bodyParams.map((text) => ({ type: "text", text }))
            },
            ...(input.buttonPayloads ?? []).map((override) => ({
              type: "button",
              sub_type: "quick_reply",
              index: String(override.index),
              parameters: [{ type: "payload", payload: override.payload }]
            })),
            ...(input.urlButtonParams ?? []).map((param) => ({
              type: "button",
              sub_type: "url",
              index: String(param.index),
              parameters: [{ type: "text", text: param.text }]
            }))
          ]
        }
      })
    });
    return { waMessageId: extractMessageId(body) };
  }

  async sendDocumentMessage(
    creds: WhatsAppAccountCredentials,
    input: SendDocumentMessageInput
  ): Promise<SendMessageResult> {
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/messages`, creds.accessToken, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.toE164.replace("+", ""),
        type: "document",
        document: { link: input.documentUrl, filename: input.filename, caption: input.caption }
      })
    });
    return { waMessageId: extractMessageId(body) };
  }

  async sendLocationMessage(
    creds: WhatsAppAccountCredentials,
    input: SendLocationMessageInput
  ): Promise<SendMessageResult> {
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/messages`, creds.accessToken, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.toE164.replace("+", ""),
        type: "location",
        location: {
          latitude: input.latitude,
          longitude: input.longitude,
          name: input.name,
          address: input.address
        }
      })
    });
    return { waMessageId: extractMessageId(body) };
  }

  async sendTextMessage(creds: WhatsAppAccountCredentials, input: SendTextMessageInput): Promise<SendMessageResult> {
    const content = input.buttons?.length
      ? {
          type: "interactive",
          interactive: {
            type: "button",
            body: { text: input.body },
            action: { buttons: input.buttons.map((reply) => ({ type: "reply", reply })) }
          }
        }
      : { type: "text", text: { body: input.body, preview_url: true } };
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/messages`, creds.accessToken, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", to: input.toE164.replace("+", ""), ...content })
    });
    return { waMessageId: extractMessageId(body) };
  }

  async sendListMessage(creds: WhatsAppAccountCredentials, input: SendListMessageInput): Promise<SendMessageResult> {
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/messages`, creds.accessToken, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.toE164.replace("+", ""),
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: input.body },
          action: { button: input.buttonText, sections: [{ rows: input.rows }] }
        }
      })
    });
    return { waMessageId: extractMessageId(body) };
  }

  async subscribeToWebhooks(creds: WhatsAppBusinessAccountCredentials): Promise<void> {
    await graphFetch(`${this.graphBase()}/${creds.wabaId}/subscribed_apps`, creds.accessToken, { method: "POST" });
  }

  async registerPhoneNumber(creds: WhatsAppAccountCredentials, pin: string): Promise<void> {
    // Meta allows only 10 registrations per number in 72 hours, so don't repeat one on reconnect.
    const { status } = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}?fields=status`, creds.accessToken);
    if (status === "CONNECTED") return;
    try {
      await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}/register`, creds.accessToken, {
        method: "POST",
        body: JSON.stringify({ messaging_product: "whatsapp", pin })
      });
    } catch (err) {
      if (err instanceof WhatsAppSendError && err.code === PIN_MISMATCH_CODE) {
        throw new WhatsAppSendError(
          "This number already has a two-step verification PIN. In WhatsApp Manager, open the number, turn off two-step verification, then connect again.",
          err.code
        );
      }
      throw err;
    }
  }

  async getPhoneNumberDisplay(creds: WhatsAppAccountCredentials): Promise<string> {
    const body = await graphFetch(`${this.graphBase()}/${creds.phoneNumberId}?fields=display_phone_number`, creds.accessToken);
    return (body as { display_phone_number: string }).display_phone_number;
  }

  async createTemplates(
    creds: WhatsAppBusinessAccountCredentials,
    templates: TemplateDefinition[]
  ): Promise<CreateTemplateResult[]> {
    const templatesUrl = `${this.graphBase()}/${creds.wabaId}/message_templates`;
    const listed = await graphFetch(`${templatesUrl}?fields=name,status,category,language&limit=200`, creds.accessToken);
    const existing = (listed.data ?? []) as Array<CreateTemplateResult & { language: string }>;

    const results: CreateTemplateResult[] = [];
    for (const template of templates) {
      // Meta rejects re-creating a template, so reconnecting has to reuse what is already there.
      const match = existing.find((t) => t.name === template.name && t.language === template.language);
      if (match) {
        results.push({ name: match.name, status: match.status, category: match.category });
        continue;
      }
      const body = await graphFetch(templatesUrl, creds.accessToken, {
        method: "POST",
        body: JSON.stringify({
          name: template.name,
          category: template.category,
          language: template.language,
          components: template.components
        })
      });
      results.push({
        name: template.name,
        status: (body.status as CreateTemplateResult["status"]) ?? "PENDING",
        category: (body.category as CreateTemplateResult["category"]) ?? template.category
      });
    }
    return results;
  }

  async exchangeEmbeddedSignupCode(
    code: string,
    sessionInfo?: EmbeddedSignupSessionInfo,
    redirectUri?: string
  ): Promise<EmbeddedSignupExchangeResult> {
    // The JS SDK's response_type: "code" implicitly binds the code to the page URL that
    // called FB.login as its redirect_uri — this must be echoed back exactly or Graph API
    // rejects the code (OAuthException subcode 36008 "redirect_uri mismatch").
    const redirectParam = redirectUri ? `&redirect_uri=${encodeURIComponent(redirectUri)}` : "";
    const tokenResponse = await fetch(
      `${this.graphBase()}/oauth/access_token?client_id=${this.config.appId}&client_secret=${this.config.appSecret}${redirectParam}&code=${encodeURIComponent(code)}`
    );
    const tokenBody = (await tokenResponse.json()) as { access_token?: string; error?: { message?: string; type?: string; code?: number } };
    if (!tokenResponse.ok || !tokenBody.access_token) {
      throw new WhatsAppSendError(
        `Meta rejected the Embedded Signup code: ${tokenBody.error?.message ?? "no access token returned"}`,
        String(tokenBody.error?.code ?? "UNKNOWN")
      );
    }
    const accessToken = tokenBody.access_token;

    // The frontend's WA_EMBEDDED_SIGNUP postMessage listener hands back the WABA id directly —
    // use it when present instead of guessing it from debug_token's granular_scopes, which is
    // unverified against the real Graph API response shape.
    let wabaId = sessionInfo?.wabaId;
    if (!wabaId) {
      const debugResponse = await graphFetch(`${this.graphBase()}/debug_token?input_token=${accessToken}`, accessToken);
      const granularScopes = (debugResponse as any)?.data?.granular_scopes ?? [];
      wabaId = granularScopes.find((s: any) => s.scope === "whatsapp_business_management")?.target_ids?.[0];
      if (!wabaId) throw new Error("Could not determine WABA id from Embedded Signup token");
    }

    let phoneNumberId = sessionInfo?.phoneNumberId;
    let displayPhone: string | undefined;
    if (phoneNumberId) {
      const phoneNumber = await graphFetch(`${this.graphBase()}/${phoneNumberId}?fields=display_phone_number`, accessToken);
      displayPhone = (phoneNumber as any).display_phone_number;
    } else {
      const phoneNumbers = await graphFetch(`${this.graphBase()}/${wabaId}/phone_numbers`, accessToken);
      const first = ((phoneNumbers as any).data ?? [])[0];
      if (!first) throw new Error("No phone numbers found on this WABA");
      phoneNumberId = first.id;
      displayPhone = first.display_phone_number;
    }

    return {
      wabaId,
      phoneNumberId: phoneNumberId!,
      displayPhone: displayPhone!,
      accessToken
    };
  }
}

function extractMessageId(body: Record<string, unknown>): string {
  const messages = body.messages as Array<{ id?: string }> | undefined;
  const id = messages?.[0]?.id;
  if (!id) throw new Error("WhatsApp send response did not include a message id");
  return id;
}
