import type { MetaLeadgenDetails, MetaLeadsProvider } from "./types.ts";
import type { MetaManagedPage, MetaOAuthProvider } from "./oauth.ts";

export class FakeMetaLeadsProvider implements MetaLeadsProvider {
  readonly name = "fake";
  /** Seed fixtures the test/demo driver can populate before calling fetchLead(). */
  readonly fixtures = new Map<string, MetaLeadgenDetails>();

  async fetchLead(leadgenId: string): Promise<MetaLeadgenDetails> {
    const fixture = this.fixtures.get(leadgenId);
    if (!fixture) throw new Error(`No fake Meta lead fixture registered for ${leadgenId}`);
    return fixture;
  }
}

/** Simulates the Facebook Login for Business OAuth flow, with no real redirect. */
export class FakeMetaOAuthProvider implements MetaOAuthProvider {
  readonly name = "fake";
  /** Demo/test seam: set this before a callback to control how many Pages the "user" manages. */
  pagesToReturn: MetaManagedPage[] = [
    {
      id: "fake-page-1",
      name: "Skyline Realty (Demo Page)",
      accessToken: "fake-page-access-token-1",
      instagramBusinessAccount: { id: "fake-ig-1", username: "skyline.realty.demo" }
    }
  ];

  readonly subscribedPages: string[] = [];

  async subscribePageToWebhooks(pageId: string, _pageAccessToken: string): Promise<void> {
    this.subscribedPages.push(pageId);
  }

  buildAuthorizeUrl(state: string): string {
    return `https://example.com/fake-facebook-oauth-dialog?state=${encodeURIComponent(state)}`;
  }

  async exchangeCode(_code: string): Promise<{ accessToken: string }> {
    return { accessToken: "fake-user-access-token" };
  }

  async getLongLivedToken(_shortLivedAccessToken: string): Promise<{ accessToken: string }> {
    return { accessToken: "fake-long-lived-user-token" };
  }

  async listManagedPages(_userAccessToken: string): Promise<MetaManagedPage[]> {
    return this.pagesToReturn;
  }
}
