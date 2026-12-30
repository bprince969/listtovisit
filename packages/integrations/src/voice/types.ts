export interface OutboundCallVariables {
  lead_id: string;
  call_ref: string;
  lead_name: string;
  org_name: string;
  agent_name: string;
  project_name: string;
  locality: string;
  city: string;
  configurations: string;
  price_range: string;
  price_min: string;
  carpet_area: string;
  rera_number: string;
  highlights: string;
  visit_hours: string;
  has_listing: string;
  /** Everything the agent may tell the buyer about the property, in one line. */
  property_details: string;
  /** Today in IST, so the agent can turn "Sunday" into a date. */
  today: string;
  /** On a follow-up call, what was said last time. Empty on a first call. */
  previous_call: string;
}

export interface StartOutboundCallInput {
  toE164: string;
  /** Our own call id — passed through to Sarvam as `call_ref` so webhooks can resolve it. */
  externalRef: string;
  variables: OutboundCallVariables;
  /** The agency's own number. Without it the shared one is used. */
  from?: { phone: string; connectionId: string | null };
}

export interface StartOutboundCallResult {
  /** The voice provider's own interaction/call id (Sarvam's `interaction_id`). */
  providerCallId: string;
}

/**
 * Wraps a voice-calling platform. Sarvam Voice Agents is the only implementation today
 * (see ./sarvam.ts); this interface exists so a self-built LiveKit pipeline could replace
 * it later without touching the dial worker or the API routes (spec section 3).
 */
export interface VoiceProvider {
  readonly name: string;
  startOutboundCall(input: StartOutboundCallInput): Promise<StartOutboundCallResult>;
}
