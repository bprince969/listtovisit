export interface YouTubeOAuthResult {
  accessToken: string;
  refreshToken: string;
  channelId: string;
  channelTitle: string;
}

export interface YouTubeOAuthProvider {
  readonly name: string;
  /** The one-time code -> token exchange, done once when the org connects its channel. */
  exchangeCode(code: string): Promise<YouTubeOAuthResult>;
  /** Google access tokens expire in ~1h — publish always refreshes first rather than tracking
   * expiry timestamps. */
  refreshAccessToken(refreshToken: string): Promise<{ accessToken: string }>;
}

export interface YouTubeUploadInput {
  accessToken: string;
  videoBuffer: Buffer;
  title: string;
  description: string;
}

export interface YouTubePublishProvider {
  readonly name: string;
  uploadVideo(input: YouTubeUploadInput): Promise<{ externalPostId: string }>;
}
