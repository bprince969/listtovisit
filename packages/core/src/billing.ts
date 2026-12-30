export const PLAN_IDS = ["SOLO", "AGENCY"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

interface PlanDefinition {
  name: string;
  basePaise: number;
  /** Users covered by the base price, the owner included. */
  includedUsers: number;
  extraUserPaise: number;
  minUsers: number;
  maxUsers: number;
  minutesPerMonth: number;
}

/** Monthly prices, with all taxes included. Changing one affects new subscriptions only. */
export const PLANS: Record<PlanId, PlanDefinition> = {
  SOLO: { name: "Solo", basePaise: 4_999_00, includedUsers: 1, extraUserPaise: 1_999_00, minUsers: 1, maxUsers: 4, minutesPerMonth: 225 },
  AGENCY: { name: "Agency", basePaise: 14_999_00, includedUsers: 5, extraUserPaise: 1_000_00, minUsers: 5, maxUsers: 50, minutesPerMonth: 675 }
};

/** Minutes given once, at sign-up. */
export const FREE_TRIAL_MINUTES = 10;

/**
 * What an agency without a plan can do in total. Leads are never limited: losing a buyer's
 * enquiry would hurt the agency more than it would encourage them to pay.
 */
export const FREE_LIMITS = { listings: 5, posts: 5, videos: 5, whatsappMessages: 20 } as const;
export type FreeLimitKind = keyof typeof FREE_LIMITS;

/** Prices with all taxes included. Top-up minutes don't expire. */
export const TOPUP_PACKS = [
  { id: "MIN_250", minutes: 250, paise: 2_199_00 },
  { id: "MIN_1000", minutes: 1000, paise: 7_999_00 }
] as const;
export type TopupPackId = (typeof TOPUP_PACKS)[number]["id"];

export function isValidSeatCount(plan: PlanId, users: number): boolean {
  return Number.isInteger(users) && users >= PLANS[plan].minUsers && users <= PLANS[plan].maxUsers;
}

export function planPricePaise(plan: PlanId, users: number): number {
  return PLANS[plan].basePaise + PLANS[plan].extraUserPaise * Math.max(0, users - PLANS[plan].includedUsers);
}

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

/** What moving to a dearer plan costs now, for the days left until the new subscription starts. */
export function prorateUpgrade(
  from: { amountPaise: number; minutes: number },
  to: { amountPaise: number; minutes: number },
  now: Date,
  startsAt: Date
): { upfrontPaise: number; bonusMinutes: number } {
  const fraction = Math.min(1, Math.max(0, (startsAt.getTime() - now.getTime()) / MONTH_MS));
  const difference = to.amountPaise - from.amountPaise;
  if (difference <= 0) return { upfrontPaise: 0, bonusMinutes: 0 };
  // Razorpay's smallest charge is one rupee.
  return { upfrontPaise: Math.max(100, Math.round(difference * fraction)), bonusMinutes: Math.max(0, Math.floor((to.minutes - from.minutes) * fraction)) };
}
