import type { StartOutboundCallInput, StartOutboundCallResult, VoiceProvider } from "./types.ts";

export interface SarvamVoiceProviderConfig {
  apiKey: string;
  apiBase: string;
  orgId: string;
  workspaceId: string;
  appId: string;
  appVersion: number;
  connectionId: string;
  agentPhoneNumber: string;
  /** Our own secret, embedded as a query param on the webhook URL we give Sarvam (its
   * webhook_config has no header/auth field, so a query param is the only lever we have). */
  toolToken: string;
  /** Used to build the webhook URL Sarvam calls back on call events. */
  publicBaseUrl: string;
  /** Send `property_details` and `today` too. Turn on only once the agent version declares both. */
  sendPropertyDetails: boolean;
  /** Send `previous_call` too. Turn on only once the agent version declares it. */
  sendPreviousCall: boolean;
}

// This is the real request shape, taken from this agent's own "Deploy with Code" page in
// Sarvam's dashboard (apps.sarvam.ai), not a guess. The agent itself ("<app-id>")
// currently only declares 4 input variables (call_summary, company_name, project_name,
// user_name) — far fewer than the rich set in docs/sarvam-agent-setup.md. If/when more
// variables (locality, price_range, etc.) are added to the agent in Sarvam's dashboard, extend
// the mapping below to pass them through too.
function buildOutboundCallRequest(config: SarvamVoiceProviderConfig, input: StartOutboundCallInput) {
  const webhookUrl = new URL("/sarvam/webhook", config.publicBaseUrl);
  webhookUrl.searchParams.set("token", config.toolToken);

  return {
    url: `${config.apiBase}/api/outbounds/v1/orgs/${config.orgId}/workspaces/${config.workspaceId}/outbounds`,
    body: {
      app_config: {
        app_id: config.appId,
        app_version: config.appVersion,
        app_type: "agent",
        connection_config: {
          connection_id: input.from?.connectionId ?? config.connectionId,
          agent_phone_number: input.from?.phone ?? config.agentPhoneNumber
        },
        agent_variables: {
          call_summary: "",
          company_name: input.variables.org_name,
          project_name: input.variables.project_name,
          user_name: input.variables.lead_name,
          ...(config.sendPropertyDetails ? { property_details: input.variables.property_details, today: input.variables.today } : {}),
          ...(config.sendPreviousCall ? { previous_call: input.variables.previous_call } : {})
        }
      },
      user_config: {
        user_phone_number: input.toE164
      },
      webhook_config: {
        url: webhookUrl.toString(),
        metadata: {
          lead_id: input.variables.lead_id,
          call_ref: input.externalRef
        }
      }
    }
  };
}

export class SarvamVoiceProvider implements VoiceProvider {
  readonly name = "sarvam";

  constructor(private readonly config: SarvamVoiceProviderConfig) {}

  async startOutboundCall(input: StartOutboundCallInput): Promise<StartOutboundCallResult> {
    const { url, body } = buildOutboundCallRequest(this.config, input);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": this.config.apiKey
      },
      body: JSON.stringify(body)
    });

    const text = await response.text().catch(() => "");
    if (!response.ok) {
      throw new Error(`Sarvam outbound call request failed (${response.status}): ${text}`);
    }

    // VERIFY: the response's actual id field isn't shown in the "Deploy with Code" snippet.
    // Fall back to our own call_ref so the call row still has a usable reference either way.
    let data: Record<string, unknown> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      // non-JSON response body — fall through to the externalRef fallback below.
    }
    const providerCallId =
      (data.id as string | undefined) ??
      (data.outbound_id as string | undefined) ??
      (data.interaction_id as string | undefined) ??
      (data.call_id as string | undefined) ??
      input.externalRef;

    return { providerCallId };
  }
}
