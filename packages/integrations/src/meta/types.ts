export interface MetaLeadFieldData {
  name: string;
  values: string[];
}

export interface MetaLeadgenDetails {
  leadgenId: string;
  formId: string;
  pageId: string;
  createdTime: string;
  fieldData: MetaLeadFieldData[];
  adId?: string;
  adsetId?: string;
  campaignId?: string;
}

export interface MetaLeadsProvider {
  readonly name: string;
  fetchLead(leadgenId: string, pageAccessToken: string): Promise<MetaLeadgenDetails>;
}

/** Pulls a loose value out of Meta's field_data array by field name (case-insensitive, partial match). */
export function pickFieldValue(fieldData: MetaLeadFieldData[], namesToTry: string[]): string | undefined {
  for (const wanted of namesToTry) {
    const match = fieldData.find((f) => f.name.toLowerCase().includes(wanted.toLowerCase()));
    if (match?.values?.[0]) return match.values[0];
  }
  return undefined;
}
