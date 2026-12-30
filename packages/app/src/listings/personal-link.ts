const PERSONAL = /^(.+)--([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

/**
 * The last part of a property link that we send to one lead, so their visit can be recognised.
 * Letters, digits and dashes only: it fills the URL button of an approved WhatsApp template, and
 * anything else risks being escaped. Listing slugs never contain a double dash.
 */
export function personalLinkPath(slug: string, leadId: string): string {
  return `${slug}--${leadId}`;
}

export function parsePersonalLink(path: string): { slug: string; leadId: string } | null {
  const match = PERSONAL.exec(path);
  return match ? { slug: encodeURIComponent(match[1]!), leadId: match[2]!.toLowerCase() } : null;
}
