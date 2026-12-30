import type { StorageProvider } from "./types.ts";

/** Keeps uploaded bytes in memory and serves them back a data: URL — no real bucket needed for tests/demo. */
export class FakeStorageProvider implements StorageProvider {
  readonly name = "fake";
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async putObject(key: string, body: Buffer, contentType: string): Promise<{ url: string }> {
    this.objects.set(key, { body, contentType });
    return { url: `data:${contentType};base64,${body.toString("base64")}` };
  }
}
