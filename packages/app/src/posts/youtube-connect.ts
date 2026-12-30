import { schema, type Database, upsertRow } from "@pt/db";
import { encryptSecret } from "@pt/core";
import type { YouTubeOAuthProvider } from "@pt/integrations";

export async function connectYoutubeAccount(
  db: Database,
  youtubeOAuth: YouTubeOAuthProvider,
  tokenEncryptionKey: string,
  orgId: string,
  code: string
): Promise<{ channelTitle: string }> {
  const result = await youtubeOAuth.exchangeCode(code);
  if (!result.refreshToken) {
    // Google only returns a refresh_token on first consent (access_type=offline&prompt=consent).
    // Without it we can't refresh the access token later, so publishing would silently start
    // failing once the short-lived access token expires — surface this now instead.
    throw new Error("Google did not return a refresh token — revoke the app's access in your Google account and reconnect");
  }

  const encryptedAccessToken = encryptSecret(result.accessToken, tokenEncryptionKey);
  const encryptedRefreshToken = encryptSecret(result.refreshToken, tokenEncryptionKey);

  await upsertRow(db, schema.socialAccounts, {
    orgId,
    provider: "YOUTUBE",
    externalAccountId: result.channelId,
    displayName: result.channelTitle,
    encryptedAccessToken,
    encryptedRefreshToken
  }, { match: ["orgId", "provider"], set: { externalAccountId: result.channelId, displayName: result.channelTitle, encryptedAccessToken, encryptedRefreshToken } });

  return { channelTitle: result.channelTitle };
}
