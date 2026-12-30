export interface MetaManagedPage {
  id: string;
  name: string;
  accessToken: string;
  instagramBusinessAccount?: { id: string; username: string };
}

export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  graphVersion: string;
  redirectUri: string;
}

/**
 * leads_retrieval and instagram_content_publish are Advanced Access permissions — Meta only
 * grants them to everyone once the app passes App Review + Business Verification. Until then
 * this flow still works, but only for accounts that are Admins/Developers/Testers on the Meta
 * app itself (Development Mode access) — see docs/verify.md.
 */
export const META_OAUTH_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_manage_metadata",
  "pages_messaging",
  "leads_retrieval",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_messages",
  "business_management"
].join(",");

export interface MetaOAuthProvider {
  readonly name: string;
  buildAuthorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<{ accessToken: string }>;
  getLongLivedToken(shortLivedAccessToken: string): Promise<{ accessToken: string }>;
  listManagedPages(userAccessToken: string): Promise<MetaManagedPage[]>;
  /** Without this, Meta never sends this Page's leads or DMs to our webhook. */
  subscribePageToWebhooks(pageId: string, pageAccessToken: string): Promise<void>;
}

export class MetaPageSubscribeError extends Error {
  override name = "MetaPageSubscribeError";
}

interface GraphOAuthErrorBody {
  error?: { message?: string };
}

/**
 * VERIFY: built from Meta's public "Facebook Login for Business" + Graph API docs, not
 * confirmed against a real Meta app — see docs/verify.md. In particular: the exact `/me/accounts`
 * response shape (especially the nested `instagram_business_account` field) and whether a Page
 * access token returned there is long-lived by default when exchanged using a long-lived user
 * token (per Meta's docs it should be, but this is unverified against a live response).
 */
export class MetaGraphOAuthProvider implements MetaOAuthProvider {
  readonly name = "meta-graph";

  constructor(private readonly config: MetaOAuthConfig) {}

  private graphBase(): string {
    return `https://graph.facebook.com/${this.config.graphVersion}`;
  }

  buildAuthorizeUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.config.appId,
      redirect_uri: this.config.redirectUri,
      state,
      scope: META_OAUTH_SCOPES,
      response_type: "code"
    });
    return `https://www.facebook.com/${this.config.graphVersion}/dialog/oauth?${params.toString()}`;
  }

  async exchangeCode(code: string): Promise<{ accessToken: string }> {
    const url = new URL(`${this.graphBase()}/oauth/access_token`);
    url.searchParams.set("client_id", this.config.appId);
    url.searchParams.set("client_secret", this.config.appSecret);
    url.searchParams.set("redirect_uri", this.config.redirectUri);
    url.searchParams.set("code", code);
    const response = await fetch(url);
    const body = (await response.json().catch(() => ({}))) as { access_token?: string } & GraphOAuthErrorBody;
    if (!response.ok || !body.access_token) {
      throw new Error(`Facebook OAuth code exchange failed: ${body.error?.message ?? response.statusText}`);
    }
    return { accessToken: body.access_token };
  }

  async getLongLivedToken(shortLivedAccessToken: string): Promise<{ accessToken: string }> {
    const url = new URL(`${this.graphBase()}/oauth/access_token`);
    url.searchParams.set("grant_type", "fb_exchange_token");
    url.searchParams.set("client_id", this.config.appId);
    url.searchParams.set("client_secret", this.config.appSecret);
    url.searchParams.set("fb_exchange_token", shortLivedAccessToken);
    const response = await fetch(url);
    const body = (await response.json().catch(() => ({}))) as { access_token?: string } & GraphOAuthErrorBody;
    if (!response.ok || !body.access_token) {
      throw new Error(`Facebook long-lived token exchange failed: ${body.error?.message ?? response.statusText}`);
    }
    return { accessToken: body.access_token };
  }

  async subscribePageToWebhooks(pageId: string, pageAccessToken: string): Promise<void> {
    const response = await fetch(`${this.graphBase()}/${encodeURIComponent(pageId)}/subscribed_apps`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageAccessToken}` },
      body: JSON.stringify({ subscribed_fields: ["leadgen", "messages"] })
    });
    const body = (await response.json().catch(() => ({}))) as { success?: boolean } & GraphOAuthErrorBody;
    if (!response.ok || !body.success) {
      throw new MetaPageSubscribeError(`Facebook didn't allow lead and message updates for this Page: ${body.error?.message ?? response.statusText}`);
    }
  }

  async listManagedPages(userAccessToken: string): Promise<MetaManagedPage[]> {
    const url = new URL(`${this.graphBase()}/me/accounts`);
    url.searchParams.set("fields", "id,name,access_token,instagram_business_account{id,username}");
    url.searchParams.set("access_token", userAccessToken);
    const response = await fetch(url);
    const body = (await response.json().catch(() => ({}))) as {
      data?: Array<{
        id: string;
        name: string;
        access_token: string;
        instagram_business_account?: { id: string; username: string };
      }>;
    } & GraphOAuthErrorBody;
    if (!response.ok || !body.data) {
      throw new Error(`Failed to list managed Facebook Pages: ${body.error?.message ?? response.statusText}`);
    }
    return body.data.map((p) => ({
      id: p.id,
      name: p.name,
      accessToken: p.access_token,
      instagramBusinessAccount: p.instagram_business_account
        ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username }
        : undefined
    }));
  }
}
