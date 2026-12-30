import { schema, type Database, upsertRow } from "@pt/db";
import { decryptSecret, encryptSecret, signPayload, verifySignature } from "@pt/core";
import type { MetaManagedPage, MetaOAuthProvider } from "@pt/integrations";
import { connectMetaPage } from "./connect-meta-page.ts";

// How long a broker has to actually click through Facebook's consent screen before the `state`
// param (and so the whole attempt) is rejected as stale.
const STATE_TTL_MS = 10 * 60 * 1000;
// How long a broker has to finish in the dashboard, picking a Page if they manage several, before the encrypted page list embedded in the URL is rejected as stale.
const PENDING_TTL_MS = 10 * 60 * 1000;

/** Who pressed "Connect with Facebook", and for which agency. Only they may finish the connection. */
export interface MetaConnectOwner {
  orgId: string;
  userId: string;
}

/** Carries the owner through Facebook's own redirect without server-side session storage, signed
 * the same way session cookies are (see packages/app/src/auth/magic-link.ts). */
export function createMetaOAuthState(owner: MetaConnectOwner, secret: string): string {
  const { orgId, userId } = owner;
  const encoded = Buffer.from(JSON.stringify({ orgId, userId, issuedAt: Date.now() })).toString("base64url");
  return `${encoded}.${signPayload(encoded, secret)}`;
}

export function verifyMetaOAuthState(state: string, secret: string): MetaConnectOwner | null {
  const [encoded, signature] = state.split(".");
  if (!encoded || !signature || !verifySignature(encoded, signature, secret)) return null;
  try {
    const { orgId, userId, issuedAt } = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<MetaConnectOwner> & { issuedAt: number };
    if (!orgId || !userId || Date.now() - issuedAt > STATE_TTL_MS) return null;
    return { orgId, userId };
  } catch {
    return null;
  }
}

interface PendingPagesPayload extends MetaConnectOwner {
  expiresAt: number;
  pages: MetaManagedPage[];
}

export class PendingMetaPagesError extends Error {}

/**
 * Opens the page list made by handleMetaOAuthCallback, but only for the person who started. Without
 * that check, someone could send their own sign-in link to a victim, and the victim's Page would
 * end up connected to the sender's agency.
 */
function openPendingPages(token: string, encryptionKey: string, owner: MetaConnectOwner): MetaManagedPage[] {
  let payload: PendingPagesPayload;
  try {
    payload = JSON.parse(decryptSecret(token, encryptionKey)) as PendingPagesPayload;
  } catch {
    throw new PendingMetaPagesError("That Facebook sign-in didn't work. Please connect again.");
  }
  if (payload.orgId !== owner.orgId || payload.userId !== owner.userId) {
    throw new PendingMetaPagesError("That Facebook sign-in was started from another account, so nothing was connected. To connect your page, start from here.");
  }
  if (Date.now() > payload.expiresAt) throw new PendingMetaPagesError("That took too long. Please connect again.");
  return payload.pages;
}

/** For the page-picker UI: names only, never the access tokens. */
export function listPendingPages(
  token: string,
  encryptionKey: string,
  owner: MetaConnectOwner
): Array<{ id: string; name: string; instagramUsername?: string }> {
  return openPendingPages(token, encryptionKey, owner).map((p) => ({
    id: p.id,
    name: p.name,
    instagramUsername: p.instagramBusinessAccount?.username
  }));
}

export interface FinalizeMetaPageResult {
  pageName: string;
  instagramUsername?: string;
}

/**
 * Saves one chosen Facebook Page as this org's connection for Lead Ads (`meta_pages`), Facebook
 * post publishing (`social_accounts` / META_PAGE) and, if the Page has one linked, Instagram post
 * publishing + DM handoff (`social_accounts` / INSTAGRAM) — the one OAuth grant covers all three
 * existing manual-token flows (see dm-inbound.ts, portal-export callers, meta-webhook.ts).
 */
export async function finalizeMetaPageConnection(
  db: Database,
  metaOAuth: MetaOAuthProvider,
  encryptionKey: string,
  orgId: string,
  page: MetaManagedPage
): Promise<FinalizeMetaPageResult> {
  const { encryptedPageToken } = await connectMetaPage(db, metaOAuth, encryptionKey, {
    orgId,
    pageId: page.id,
    pageAccessToken: page.accessToken
  });

  await upsertRow(db, schema.socialAccounts, { orgId, provider: "META_PAGE", externalAccountId: page.id, displayName: page.name, encryptedAccessToken: encryptedPageToken }, { match: ["orgId", "provider"], set: { externalAccountId: page.id, displayName: page.name, encryptedAccessToken: encryptedPageToken } });

  if (page.instagramBusinessAccount) {
    await upsertRow(db, schema.socialAccounts, {
        orgId,
        provider: "INSTAGRAM",
        externalAccountId: page.instagramBusinessAccount.id,
        displayName: page.instagramBusinessAccount.username,
        encryptedAccessToken: encryptedPageToken
      }, { match: ["orgId", "provider"], set: {
          externalAccountId: page.instagramBusinessAccount.id,
          displayName: page.instagramBusinessAccount.username,
          encryptedAccessToken: encryptedPageToken
    } });
  }

  return { pageName: page.name, instagramUsername: page.instagramBusinessAccount?.username };
}

export type MetaOAuthCallbackResult = { status: "PENDING"; pendingToken: string } | { status: "NO_PAGES" };

/**
 * Runs after Facebook redirects back with a `code`: exchanges it and lists the Pages the person
 * manages. Saves nothing, because this request doesn't show who is signed in to the dashboard. The
 * dashboard finishes with finalizePendingMetaPage. The list is encrypted, not just signed, because
 * it holds real Page access tokens.
 */
export async function handleMetaOAuthCallback(
  metaOAuth: MetaOAuthProvider,
  encryptionKey: string,
  owner: MetaConnectOwner,
  code: string
): Promise<MetaOAuthCallbackResult> {
  const shortLived = await metaOAuth.exchangeCode(code);
  const longLived = await metaOAuth.getLongLivedToken(shortLived.accessToken);
  const pages = await metaOAuth.listManagedPages(longLived.accessToken);
  if (pages.length === 0) return { status: "NO_PAGES" };
  const payload: PendingPagesPayload = { orgId: owner.orgId, userId: owner.userId, expiresAt: Date.now() + PENDING_TTL_MS, pages };
  return { status: "PENDING", pendingToken: encryptSecret(JSON.stringify(payload), encryptionKey) };
}

/** Connects the chosen Page to the agency of the person who started. */
export async function finalizePendingMetaPage(
  db: Database,
  metaOAuth: MetaOAuthProvider,
  encryptionKey: string,
  owner: MetaConnectOwner,
  pendingToken: string,
  pageId: string
): Promise<FinalizeMetaPageResult> {
  const page = openPendingPages(pendingToken, encryptionKey, owner).find((p) => p.id === pageId);
  if (!page) throw new PendingMetaPagesError("That page wasn't part of this Facebook sign-in. Please connect again.");
  return finalizeMetaPageConnection(db, metaOAuth, encryptionKey, owner.orgId, page);
}
