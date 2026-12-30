import { eq } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import type { AppQueues } from "../queues/ports.ts";
import { releaseHold } from "../wallet/ledger.ts";
import { handleOnEnd } from "./sarvam-handlers.ts";
import { resolveCall } from "./resolve-call.ts";
import { handleUnansweredCall } from "./unanswered.ts";

export interface SarvamOutboundWebhookInput {
  interactionId?: string | null;
  callRef?: string | null;
  /** Sarvam's own call-attempt outcome, e.g. "connected", "no-answer", "busy", "failed". */
  status: string;
  durationSeconds?: number | null;
  transcript?: { role: string; en_text?: string | null }[] | null;
  callSummary?: string | null;
  recordingUrl?: string | null;
}

// Best-effort only: this real Sarvam app doesn't give us a structured call_outcome enum the
// way docs/sarvam-agent-setup.md assumed (that assumed Sarvam's dashboard had Enum output
// variables with an extraction prompt — this app only has a freeform call_summary). Until the
// agent's own variable set is extended (or a dedicated LLM extraction step is added), classify
// from simple keywords in the summary. VERIFY/replace this before relying on it for real broker
// traffic — it will misclassify anything that doesn't use these specific phrases.
function classifyOutcomeFromSummary(summary: string): string {
  const s = summary.toLowerCase();
  if (/\bdo\s*not\s*call\b|don'?t call (me|again)/.test(s)) return "DO_NOT_CALL";
  if (/wrong number/.test(s)) return "WRONG_NUMBER";
  if (/already (bought|purchased)/.test(s)) return "ALREADY_BOUGHT";
  if (/not interested/.test(s)) return "NOT_INTERESTED";
  if (/budget.*(mismatch|too high|too low|doesn'?t match|out of (budget|range))/.test(s)) return "BUDGET_MISMATCH";
  if (/site visit/.test(s) && /(agreed|booked|scheduled|confirmed|yes)/.test(s)) return "SITE_VISIT_BOOKED";
  if (/callback|call (me )?back/.test(s)) return "CALLBACK_REQUESTED";
  return "INTERESTED_FOLLOW_UP";
}

/**
 * Handles the real apps.sarvam.ai outbound-call webhook — one consolidated POST after the
 * whole call attempt ends (not a separate on_start/on_end pair the way docs/sarvam-agent-setup.md
 * assumed for the other Sarvam product). Reuses handleOnEnd for the "connected" path so charge
 * settlement, qualification merge, and lead-status mapping all go through the same tested logic
 * as the originally-assumed flow.
 */
export async function handleSarvamOutboundWebhook(
  db: Database,
  queues: AppQueues,
  input: SarvamOutboundWebhookInput
): Promise<{ callId: string } | null> {
  const call = await resolveCall(db, { interactionId: input.interactionId, callRef: input.callRef });
  if (!call) return null;

  if (input.status !== "connected") {
    await db.update(schema.calls).set({ status: "NO_ANSWER", updatedAt: new Date() }).where(eq(schema.calls.id, call.id));
    if (call.holdId) await releaseHold(db, call.holdId);

    const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
    if (lead) await handleUnansweredCall(db, queues, lead);
    return { callId: call.id };
  }

  const transcriptText = (input.transcript ?? [])
    .map((turn) => `${turn.role}: ${turn.en_text ?? ""}`)
    .join("\n");
  const summary = input.callSummary ?? "";
  const outcome = classifyOutcomeFromSummary(summary);

  return handleOnEnd(
    db,
    queues,
    { callRef: input.callRef, interactionId: input.interactionId },
    {
      callLength: input.durationSeconds,
      callOutcome: outcome,
      transcript: transcriptText,
      recordingUrl: input.recordingUrl,
      outputs: { call_summary: summary }
    }
  );
}
