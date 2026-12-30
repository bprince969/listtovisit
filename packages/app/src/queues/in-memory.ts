import type { EnqueueOptions, QueuePort } from "./ports.ts";

export interface InMemoryJob<T> {
  data: T;
  opts?: EnqueueOptions;
}

/** For unit tests: records every enqueued job without needing Redis. */
export class InMemoryQueue<T> implements QueuePort<T> {
  readonly jobs: InMemoryJob<T>[] = [];

  async add(data: T, opts?: EnqueueOptions): Promise<void> {
    this.jobs.push({ data, opts });
  }
}
