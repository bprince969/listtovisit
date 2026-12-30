import type { YouTubePublishProvider, YouTubeUploadInput } from "./types.ts";

interface YouTubeUploadResponse {
  id?: string;
  error?: { message?: string };
}

/**
 * VERIFY: built from the YouTube Data API v3 docs, not confirmed against a real Google Cloud
 * project — see docs/verify.md. Uses the simple single-request "multipart" upload (not the
 * chunked resumable protocol) since this build's videos are short slideshow clips; Google
 * recommends resumable uploads for anything larger or on a flakier connection.
 */
export class YouTubeDataApiPublishProvider implements YouTubePublishProvider {
  readonly name = "youtube-data-api";

  async uploadVideo(input: YouTubeUploadInput): Promise<{ externalPostId: string }> {
    const metadata = {
      snippet: { title: input.title.slice(0, 100), description: input.description },
      status: { privacyStatus: "public" }
    };
    const boundary = `pt_boundary_${Date.now()}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
      input.videoBuffer,
      Buffer.from(`\r\n--${boundary}--`)
    ]);

    const response = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body
    });
    const json = (await response.json()) as YouTubeUploadResponse;
    if (!response.ok || !json.id) {
      throw new Error(`YouTube upload failed: ${json.error?.message ?? response.statusText}`);
    }
    return { externalPostId: json.id };
  }
}
