import type {
  CallWatchdogJobData,
  DialJobData,
  GeneratePostAssetsJobData,
  MetaFetchLeadJobData,
  PostCallJobData,
  PublishPostChannelJobData,
  WhatsappSendJobData
} from "./jobs.ts";

export interface EnqueueOptions {
  jobId?: string;
  /** Milliseconds to delay the job by. */
  delay?: number;
}

/**
 * A thin abstraction over a BullMQ queue so business logic in @pt/app never imports
 * BullMQ/Redis directly — tests can supply an in-memory fake (see ./in-memory.ts) instead
 * of standing up Redis for every unit test, while the real queue backs apps/api and
 * apps/workers (see ./bullmq.ts).
 */
export interface QueuePort<T> {
  add(data: T, opts?: EnqueueOptions): Promise<void>;
}

export interface AppQueues {
  dial: QueuePort<DialJobData>;
  metaFetchLead: QueuePort<MetaFetchLeadJobData>;
  callWatchdog: QueuePort<CallWatchdogJobData>;
  postCall: QueuePort<PostCallJobData>;
  whatsapp: QueuePort<WhatsappSendJobData>;
  generatePostAssets: QueuePort<GeneratePostAssetsJobData>;
  publishPostChannel: QueuePort<PublishPostChannelJobData>;
}
