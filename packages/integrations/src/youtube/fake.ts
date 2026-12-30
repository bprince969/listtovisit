import { randomUUID } from "node:crypto";
import type { YouTubeOAuthProvider, YouTubeOAuthResult, YouTubePublishProvider, YouTubeUploadInput } from "./types.ts";

export class FakeYouTubeOAuthProvider implements YouTubeOAuthProvider {
  readonly name = "fake";

  async exchangeCode(code: string): Promise<YouTubeOAuthResult> {
    return {
      accessToken: `fake-yt-access-${code}`,
      refreshToken: `fake-yt-refresh-${code}`,
      channelId: `fake-channel-${code}`,
      channelTitle: "Demo YouTube Channel"
    };
  }

  async refreshAccessToken(_refreshToken: string): Promise<{ accessToken: string }> {
    return { accessToken: `fake-yt-access-refreshed-${randomUUID()}` };
  }
}

export class FakeYouTubePublishProvider implements YouTubePublishProvider {
  readonly name = "fake";
  readonly uploaded: YouTubeUploadInput[] = [];

  async uploadVideo(input: YouTubeUploadInput): Promise<{ externalPostId: string }> {
    this.uploaded.push(input);
    return { externalPostId: `fake_yt_${randomUUID()}` };
  }
}
