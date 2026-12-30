import { randomUUID } from "node:crypto";
import type { StartOutboundCallInput, StartOutboundCallResult, VoiceProvider } from "./types.ts";

export interface FakeCallRecord {
  providerCallId: string;
  input: StartOutboundCallInput;
  startedAt: Date;
}

/**
 * Records every call it was asked to place instead of actually dialing anyone.
 * Tests and the demo-mode call simulator drive the rest of the lifecycle by
 * POSTing to our own /sarvam/* webhook routes, exactly as the real Sarvam
 * platform would (spec section 4: "Sarvam faked at the HTTP layer").
 */
export class FakeVoiceProvider implements VoiceProvider {
  readonly name = "fake";
  readonly calls: FakeCallRecord[] = [];

  async startOutboundCall(input: StartOutboundCallInput): Promise<StartOutboundCallResult> {
    const providerCallId = `fake-interaction-${randomUUID()}`;
    this.calls.push({ providerCallId, input, startedAt: new Date() });
    return { providerCallId };
  }
}
