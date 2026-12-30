import type { YouTubeOAuthProvider, YouTubeOAuthResult } from "./types.ts";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

/**
 * VERIFY: built from Google's public OAuth2/YouTube Data API v3 docs, not confirmed against a
 * real Google Cloud project/OAuth consent screen — see docs/verify.md.
 */
export class GoogleYouTubeOAuthProvider implements YouTubeOAuthProvider {
  readonly name = "google";

  constructor(private readonly config: GoogleOAuthConfig) {}

  async exchangeCode(code: string): Promise<YouTubeOAuthResult> {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: this.config.redirectUri,
        grant_type: "authorization_code"
      })
    });
    const tokenBody = (await tokenResponse.json()) as GoogleTokenResponse;
    if (!tokenResponse.ok || !tokenBody.access_token) {
      throw new Error(`Google OAuth exchange failed: ${tokenBody.error_description ?? tokenBody.error ?? tokenResponse.statusText}`);
    }
    // A refresh_token is only returned on first consent (access_type=offline&prompt=consent on
    // the authorization URL) — if the org reconnects without revoking first, Google may omit it;
    // the caller should keep the previously stored one in that case rather than overwrite with "".

    const channelResponse = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` }
    });
    const channelBody = (await channelResponse.json()) as { items?: { id: string; snippet?: { title?: string } }[] };
    const channel = channelBody.items?.[0];
    if (!channelResponse.ok || !channel) {
      throw new Error("Could not fetch the connected YouTube channel — the account may have no YouTube channel yet");
    }

    return {
      accessToken: tokenBody.access_token,
      refreshToken: tokenBody.refresh_token ?? "",
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? "YouTube Channel"
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<{ accessToken: string }> {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: "refresh_token"
      })
    });
    const body = (await response.json()) as GoogleTokenResponse;
    if (!response.ok || !body.access_token) {
      throw new Error(`Google token refresh failed: ${body.error_description ?? body.error ?? response.statusText}`);
    }
    return { accessToken: body.access_token };
  }
}
