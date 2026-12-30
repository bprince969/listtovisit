import { and, eq } from "drizzle-orm";
import { schema, type Database, insertRows, insertIfNew } from "@pt/db";
import {
  callChargePaise,
  mapOutcomeToLeadStatus,
  mergeQualification,
  parseCallLengthSeconds,
  type CallOutcome,
  type LeadQualification
} from "@pt/core";
import { TEMPLATE_NAMES } from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import { newLedgerRef, settleHold } from "../wallet/ledger.ts";
import { wasPackSentSince } from "../whatsapp/property-pack.ts";
import { followUpAfterCall, FOLLOW_UP_CLEARED } from "../follow-ups/schedule.ts";
import { handleUnansweredCall } from "./unanswered.ts";

interface CallOutputs {
  call_length?: string | number | null;
  call_outcome?: string | null;
  bhk_preference?: string | null;
  end_use?: string | null;
  budget?: string | null;
  budget_matches?: boolean | null;
  timeline?: string | null;
  loan_needed?: boolean | null;
  call_summary?: string | null;
  site_visit_datetime?: string | null;
}

const KNOWN_OUTCOMES: readonly string[] = [
  "SITE_VISIT_BOOKED",
  "INTERESTED_FOLLOW_UP",
  "CALLBACK_REQUESTED",
  "BUDGET_MISMATCH",
  "NOT_INTERESTED",
  "ALREADY_BOUGHT",
  "WRONG_NUMBER",
  "DO_NOT_CALL",
  "NO_CONVERSATION"
];

function toCallOutcome(raw: string | null | undefined): CallOutcome {
  if (raw && KNOWN_OUTCOMES.includes(raw)) return raw as CallOutcome;
  return "NO_CONVERSATION";
}

function toQualification(outputs: CallOutputs): LeadQualification {
  return {
    bhkPreference: outputs.bhk_preference ?? null,
    endUse: outputs.end_use === "SELF_USE" || outputs.end_use === "INVESTMENT" ? outputs.end_use : null,
    budget: outputs.budget ?? null,
    budgetMatches: outputs.budget_matches ?? null,
    timeline: outputs.timeline ?? null,
    loanNeeded: outputs.loan_needed ?? null,
    callSummary: outputs.call_summary ?? null
  };
}

export interface PostCallResult {
  skipped?: "ALREADY_PROCESSED" | "CALL_NOT_FOUND";
  leadStatus?: string;
  chargePaise?: number;
}

/** spec 7.4: the post-call worker's core logic. Idempotent on `call.postCallProcessedAt`. */
export async function processPostCall(db: Database, queues: AppQueues, callId: string): Promise<PostCallResult> {
  const call = await db.query.calls.findFirst({ where: (c, { eq: eqc }) => eqc(c.id, callId) });
  if (!call) return { skipped: "CALL_NOT_FOUND" };
  if (call.postCallProcessedAt) return { skipped: "ALREADY_PROCESSED" };

  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
  if (!lead) throw new Error(`Lead ${call.leadId} not found for call ${call.id}`);
  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, call.orgId) });
  if (!org) throw new Error(`Org ${call.orgId} not found for call ${call.id}`);

  const outputs = (call.outputs ?? {}) as CallOutputs;
  const durationSeconds = parseCallLengthSeconds(outputs.call_length);
  const chargePaise = callChargePaise(durationSeconds, org.voicePricePaisePerMin);

  if (call.holdId) {
    await settleHold(db, call.holdId, chargePaise, newLedgerRef(`call-charge-${call.id}`), `Call ${call.id} (${durationSeconds}s)`);
  }

  let visit = await db.query.siteVisits.findFirst({
    where: (v, { eq: eqc, and: andc }) => andc(eqc(v.callId, call.id), eqc(v.status, "SCHEDULED"))
  });

  // Fallback (spec 7.4): the model said SITE_VISIT_BOOKED with a usable datetime, but the
  // book-site-visit tool was apparently never actually called during the conversation.
  if (!visit && toCallOutcome(outputs.call_outcome) === "SITE_VISIT_BOOKED" && outputs.site_visit_datetime && lead.listingId) {
    const parsed = new Date(outputs.site_visit_datetime);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
      await db
        .update(schema.siteVisits)
        .set({ status: "CANCELLED", updatedAt: new Date() })
        .where(and(eq(schema.siteVisits.leadId, lead.id), eq(schema.siteVisits.status, "SCHEDULED")));
      const [created] = await insertRows(db, schema.siteVisits, {
        orgId: org.id,
        leadId: lead.id,
        listingId: lead.listingId,
        callId: call.id,
        scheduledAt: parsed,
        status: "SCHEDULED",
        bookedVia: "POST_CALL_FALLBACK"
      });
      visit = created;

      if (visit) {
        const [confirmationMessage] = await insertRows(db, schema.whatsappMessages, {
          orgId: org.id,
          leadId: lead.id,
          callId: call.id,
          listingId: lead.listingId,
          toPhone: lead.phone,
          kind: "VISIT_CONFIRMATION",
          template: TEMPLATE_NAMES.siteVisitConfirmed,
          category: "UTILITY",
          status: "QUEUED"
        });
        await queues.whatsapp.add({ messageId: confirmationMessage!.id }, { jobId: `wa_visit_confirm_${visit.id}` });
      }
    }
  }

  const outcome = toCallOutcome(outputs.call_outcome);
  const leadStatus = mapOutcomeToLeadStatus(outcome, Boolean(visit));
  const mergedQualification = mergeQualification(lead.qualification, toQualification(outputs));

  await db
    .update(schema.calls)
    .set({
      durationSeconds,
      chargePaise,
      outcome,
      postCallProcessedAt: new Date(),
      updatedAt: new Date()
    })
    .where(eq(schema.calls.id, call.id));

  let nextActionAt: Date | null = null;
  if (leadStatus === "WARM_FOLLOW_UP") {
    nextActionAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  }

  await db
    .update(schema.leads)
    .set({
      status: leadStatus,
      qualification: mergedQualification,
      lastContactedAt: new Date(),
      nextActionAt,
      // UNREACHABLE is decided below, and still needs to know about any plan.
      ...(leadStatus === "WARM_FOLLOW_UP" ? followUpAfterCall(org, lead, outcome) : leadStatus === "UNREACHABLE" ? {} : FOLLOW_UP_CLEARED),
      updatedAt: new Date()
    })
    .where(eq(schema.leads.id, lead.id));

  if (leadStatus === "DO_NOT_CALL") {
    await insertIfNew(db, schema.dndNumbers, { orgId: org.id, phone: lead.phone, reason: "Requested during AI call" });
  }

  if (leadStatus === "UNREACHABLE") {
    await handleUnansweredCall(db, queues, lead);
  }

  // An interested buyer should always end up with the details, even if the agent never sent them.
  const packListingId = visit?.listingId ?? lead.listingId;
  if (
    ["SITE_VISIT_BOOKED", "INTERESTED_FOLLOW_UP"].includes(outcome) &&
    packListingId &&
    !(await wasPackSentSince(db, lead.id, null, call.createdAt))
  ) {
    const [pack] = await insertRows(db, schema.whatsappMessages, {
      orgId: org.id,
      leadId: lead.id,
      callId: call.id,
      listingId: packListingId,
      toPhone: lead.phone,
      kind: "PROPERTY_PACK",
      template: TEMPLATE_NAMES.propertyPack,
      category: "UTILITY",
      status: "QUEUED"
    });
    await queues.whatsapp.add({ messageId: pack!.id }, { jobId: `wa_pack_${call.id}` });
  }

  if (visit) {
    const managerPhone = org.closingManagerPhone;
    if (managerPhone) {
      const [managerAlert] = await insertRows(db, schema.whatsappMessages, {
        orgId: org.id,
        leadId: lead.id,
        callId: call.id,
        listingId: visit.listingId,
        toPhone: managerPhone,
        kind: "MANAGER_ALERT",
        template: TEMPLATE_NAMES.managerVisitBooked,
        category: "UTILITY",
        status: "QUEUED"
      });
      await queues.whatsapp.add({ messageId: managerAlert!.id }, { jobId: `wa_manager_alert_${visit.id}` });
    }
  }

  return { leadStatus, chargePaise };
}
