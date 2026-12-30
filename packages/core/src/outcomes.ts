export const LEAD_STATUSES = [
  "NEW",
  "QUEUED",
  "DIALING",
  "IN_CALL",
  "HOT_SITE_VISIT_BOOKED",
  "WARM_FOLLOW_UP",
  "COLD_BUDGET_MISMATCH",
  "NOT_INTERESTED",
  "UNREACHABLE",
  "DO_NOT_CALL",
  "INVALID_NUMBER"
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CALL_OUTCOMES = [
  "SITE_VISIT_BOOKED",
  "INTERESTED_FOLLOW_UP",
  "CALLBACK_REQUESTED",
  "BUDGET_MISMATCH",
  "NOT_INTERESTED",
  "ALREADY_BOUGHT",
  "WRONG_NUMBER",
  "DO_NOT_CALL",
  "NO_CONVERSATION"
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/**
 * Maps a Sarvam call_outcome to the resulting lead status. A booked site
 * visit always wins over whatever outcome the model extracted (spec 7.4).
 */
export function mapOutcomeToLeadStatus(outcome: CallOutcome, visitWasBooked: boolean): LeadStatus {
  if (visitWasBooked) return "HOT_SITE_VISIT_BOOKED";

  switch (outcome) {
    case "SITE_VISIT_BOOKED":
      return "HOT_SITE_VISIT_BOOKED";
    case "INTERESTED_FOLLOW_UP":
    case "CALLBACK_REQUESTED":
      return "WARM_FOLLOW_UP";
    case "BUDGET_MISMATCH":
      return "COLD_BUDGET_MISMATCH";
    case "NOT_INTERESTED":
    case "ALREADY_BOUGHT":
      return "NOT_INTERESTED";
    case "WRONG_NUMBER":
      return "INVALID_NUMBER";
    case "DO_NOT_CALL":
      return "DO_NOT_CALL";
    case "NO_CONVERSATION":
      return "UNREACHABLE";
    default:
      return "WARM_FOLLOW_UP";
  }
}

export const MAX_DIAL_ATTEMPTS = 4;
/** Retry delays, in minutes, after attempts 1, 2 and 3 respectively (attempt 4 is final). */
export const RETRY_DELAYS_MINUTES = [15, 120, 24 * 60];

export function nextRetryDelayMinutes(attemptJustMade: number): number | null {
  if (attemptJustMade >= MAX_DIAL_ATTEMPTS) return null;
  return RETRY_DELAYS_MINUTES[attemptJustMade - 1] ?? RETRY_DELAYS_MINUTES[RETRY_DELAYS_MINUTES.length - 1]!;
}

export function isActiveCallStatus(status: LeadStatus): boolean {
  return status === "QUEUED" || status === "DIALING" || status === "IN_CALL" || status === "HOT_SITE_VISIT_BOOKED";
}

export function isBlockedFromAutoDial(status: LeadStatus): boolean {
  return (
    status === "DO_NOT_CALL" ||
    status === "INVALID_NUMBER" ||
    status === "QUEUED" ||
    status === "DIALING" ||
    status === "IN_CALL" ||
    status === "HOT_SITE_VISIT_BOOKED"
  );
}
