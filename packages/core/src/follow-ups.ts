export type FollowUpAction = "WHATSAPP" | "CALL";
export const FOLLOW_UP_PLAN_NAMES = ["INTERESTED", "CALLBACK"] as const;
export type FollowUpPlan = (typeof FOLLOW_UP_PLAN_NAMES)[number];

/** `afterDays` counts from the previous contact, whether that was a call or a message. */
export const FOLLOW_UP_PLANS: Record<FollowUpPlan, ReadonlyArray<{ action: FollowUpAction; afterDays: number }>> = {
  INTERESTED: [
    { action: "WHATSAPP", afterDays: 1 },
    { action: "CALL", afterDays: 2 },
    { action: "WHATSAPP", afterDays: 4 }
  ],
  // They asked to be called back, so call first.
  CALLBACK: [
    { action: "CALL", afterDays: 1 },
    { action: "WHATSAPP", afterDays: 2 }
  ]
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** When the given step should happen, or null if the plan has no such step. */
export function followUpStepAt(plan: FollowUpPlan, step: number, from: Date): Date | null {
  const next = FOLLOW_UP_PLANS[plan][step];
  return next ? new Date(from.getTime() + next.afterDays * DAY_MS) : null;
}

const STOP = /^\W*(stop|unsubscribe|(please\W+)?(do\s*not|don\W?t)\s+(call|message|msg|contact)(\s+me)?(\s+(again|any\s?more))?)\W*$/i;
const NOT_INTERESTED = /^\W*(no\W+)?(i\W?a?m\W+)?not\s+interested(\W+(any\s?more|now|thanks|thank you))*\W*$/i;

/** Only whole-message matches, so "don't call now, call at 5" is not taken as an opt-out. */
export function parseOptOut(text: string | null | undefined): "STOP" | "NOT_INTERESTED" | null {
  if (!text) return null;
  if (STOP.test(text)) return "STOP";
  return NOT_INTERESTED.test(text) ? "NOT_INTERESTED" : null;
}
