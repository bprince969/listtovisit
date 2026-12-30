import { Queue, type ConnectionOptions } from "bullmq";
import { QUEUE_NAMES } from "./names.ts";
import type {
  CallWatchdogJobData,
  DialJobData,
  GeneratePostAssetsJobData,
  MetaFetchLeadJobData,
  PostCallJobData,
  PublishPostChannelJobData,
  WhatsappSendJobData
} from "./jobs.ts";
import type { AppQueues, EnqueueOptions, QueuePort } from "./ports.ts";

class BullMqQueuePort<T> implements QueuePort<T> {
  constructor(
    // Pinning NameType (6th type param) to `string` explicitly: with fewer type args,
    // BullMQ re-derives NameType via `ExtractNameType<T, string>`, which can't resolve
    // against a generic `T`, so a plain string job name fails to typecheck without this.
    private readonly queue: Queue<T, any, string, T, any, string>,
    private readonly jobName: string
  ) {}

  async add(data: T, opts?: EnqueueOptions): Promise<void> {
    await this.queue.add(this.jobName, data, {
      jobId: opts?.jobId,
      delay: opts?.delay,
      // A dial job must never be auto-retried by BullMQ itself — a redial on transient
      // failure would place a second real phone call (spec section 7.2).
      attempts: 1
    });
  }
}

export interface BullMqQueueHandles {
  queues: AppQueues;
  raw: {
    dial: Queue<DialJobData>;
    metaFetchLead: Queue<MetaFetchLeadJobData>;
    callWatchdog: Queue<CallWatchdogJobData>;
    postCall: Queue<PostCallJobData>;
    whatsapp: Queue<WhatsappSendJobData>;
    generatePostAssets: Queue<GeneratePostAssetsJobData>;
    publishPostChannel: Queue<PublishPostChannelJobData>;
  };
}

export function createBullMqQueues(connection: ConnectionOptions): BullMqQueueHandles {
  const dial = new Queue<DialJobData>(QUEUE_NAMES.dial, { connection });
  const metaFetchLead = new Queue<MetaFetchLeadJobData>(QUEUE_NAMES.metaFetchLead, { connection });
  const callWatchdog = new Queue<CallWatchdogJobData>(QUEUE_NAMES.callWatchdog, { connection });
  const postCall = new Queue<PostCallJobData>(QUEUE_NAMES.postCall, { connection });
  const whatsapp = new Queue<WhatsappSendJobData>(QUEUE_NAMES.whatsapp, { connection });
  const generatePostAssets = new Queue<GeneratePostAssetsJobData>(QUEUE_NAMES.generatePostAssets, { connection });
  const publishPostChannel = new Queue<PublishPostChannelJobData>(QUEUE_NAMES.publishPostChannel, { connection });

  return {
    queues: {
      dial: new BullMqQueuePort(dial, "dial"),
      metaFetchLead: new BullMqQueuePort(metaFetchLead, "meta-fetch-lead"),
      callWatchdog: new BullMqQueuePort(callWatchdog, "call-watchdog"),
      postCall: new BullMqQueuePort(postCall, "post-call"),
      whatsapp: new BullMqQueuePort(whatsapp, "whatsapp-send"),
      generatePostAssets: new BullMqQueuePort(generatePostAssets, "generate-post-assets"),
      publishPostChannel: new BullMqQueuePort(publishPostChannel, "publish-post-channel")
    },
    raw: { dial, metaFetchLead, callWatchdog, postCall, whatsapp, generatePostAssets, publishPostChannel }
  };
}
