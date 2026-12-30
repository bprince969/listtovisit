export interface StorageProvider {
  readonly name: string;
  putObject(key: string, body: Buffer, contentType: string): Promise<{ url: string }>;
}
