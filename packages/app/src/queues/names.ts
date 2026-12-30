export const QUEUE_NAMES = {
  dial: "dial-lead",
  metaFetchLead: "meta-fetch-lead",
  callWatchdog: "call-watchdog",
  postCall: "post-call",
  whatsapp: "whatsapp-send",
  generatePostAssets: "generate-post-assets",
  publishPostChannel: "publish-post-channel"
} as const;

/** BullMQ job ids can't contain ':'. Our ids are built from UUIDs (no colons) but we
 * sanitize defensively since some ids are derived from phone numbers (which may carry a '+'). */
export function sanitizeJobId(raw: string): string {
  return raw.replace(/[:+]/g, "_");
}

export function dialJobId(leadId: string): string {
  return sanitizeJobId(`dial_${leadId}`);
}
