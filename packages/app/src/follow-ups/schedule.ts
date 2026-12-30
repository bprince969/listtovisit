import type { Lead, Organization } from "@pt/db";
import { FOLLOW_UP_PLANS, followUpStepAt, type CallOutcome, type FollowUpAction } from "@pt/core";

type FollowUpFields = Pick<Lead, "followUpPlan" | "followUpStep" | "followUpAt">;

/** Set when a lead stops being a follow-up, or gets in touch again and so deserves a fresh plan. */
export const FOLLOW_UP_CLEARED: FollowUpFields = { followUpPlan: null, followUpStep: 0, followUpAt: null };

/** A step past the end of every plan: nothing more is scheduled, even after another call. */
export const FOLLOW_UPS_DONE = 99;

/**
 * The follow-up fields for a lead who is still interested after a call. A lead already on a plan
 * carries on from where they were: restarting it after every follow-up call would never end.
 */
export function followUpAfterCall(
  org: Pick<Organization, "autoFollowUps">,
  lead: FollowUpFields,
  outcome: CallOutcome | null,
  now = new Date()
): FollowUpFields {
  if (!lead.followUpPlan && !org.autoFollowUps) return FOLLOW_UP_CLEARED;
  const plan = lead.followUpPlan ?? (outcome === "CALLBACK_REQUESTED" ? "CALLBACK" : "INTERESTED");
  const step = lead.followUpPlan ? lead.followUpStep : 0;
  return { followUpPlan: plan, followUpStep: step, followUpAt: org.autoFollowUps ? followUpStepAt(plan, step, now) : null };
}

/** What happens next for this lead, for the dashboard. */
export function nextFollowUp(org: Pick<Organization, "autoFollowUps">, lead: FollowUpFields & Pick<Lead, "status">): { action: FollowUpAction; at: Date } | null {
  if (!org.autoFollowUps || lead.status !== "WARM_FOLLOW_UP" || !lead.followUpPlan || !lead.followUpAt) return null;
  const step = FOLLOW_UP_PLANS[lead.followUpPlan][lead.followUpStep];
  return step ? { action: step.action, at: lead.followUpAt } : null;
}
