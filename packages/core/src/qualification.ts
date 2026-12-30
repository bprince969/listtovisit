export interface LeadQualification {
  bhkPreference?: string | null;
  endUse?: "SELF_USE" | "INVESTMENT" | null;
  budget?: string | null;
  budgetMatches?: boolean | null;
  timeline?: string | null;
  loanNeeded?: boolean | null;
  callSummary?: string | null;
}

export function mergeQualification(
  existing: LeadQualification | null | undefined,
  incoming: LeadQualification
): LeadQualification {
  const base = existing ?? {};
  const merged: LeadQualification = { ...base };
  for (const key of Object.keys(incoming) as (keyof LeadQualification)[]) {
    const value = incoming[key];
    if (value !== undefined && value !== null) {
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  return merged;
}
