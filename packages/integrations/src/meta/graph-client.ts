import type { MetaLeadFieldData, MetaLeadgenDetails, MetaLeadsProvider } from "./types.ts";

export interface MetaGraphClientConfig {
  graphVersion: string;
}

export class MetaGraphLeadsProvider implements MetaLeadsProvider {
  readonly name = "meta-graph";

  constructor(private readonly config: MetaGraphClientConfig) {}

  async fetchLead(leadgenId: string, pageAccessToken: string): Promise<MetaLeadgenDetails> {
    // VERIFY: exact Graph API response shape for GET /{leadgen_id}.
    const url = `https://graph.facebook.com/${this.config.graphVersion}/${leadgenId}?access_token=${encodeURIComponent(pageAccessToken)}`;
    const response = await fetch(url);
    const body = (await response.json()) as {
      id?: string;
      form_id?: string;
      page_id?: string;
      created_time?: string;
      field_data?: MetaLeadFieldData[];
      ad_id?: string;
      adset_id?: string;
      campaign_id?: string;
      error?: { message?: string };
    };
    if (!response.ok || !body.id) {
      throw new Error(`Failed to fetch Meta lead ${leadgenId}: ${body.error?.message ?? response.statusText}`);
    }
    return {
      leadgenId: body.id,
      formId: body.form_id ?? "",
      pageId: body.page_id ?? "",
      createdTime: body.created_time ?? new Date().toISOString(),
      fieldData: body.field_data ?? [],
      adId: body.ad_id,
      adsetId: body.adset_id,
      campaignId: body.campaign_id
    };
  }
}
