import { normalizeIndianMobile } from "@pt/core";

export type PortalId = "99ACRES" | "MAGICBRICKS" | "HOUSING" | "OTHER";

export interface InboundPortalEmail {
  to: string;
  from: string;
  subject: string;
  text?: string | null;
  html?: string | null;
  messageId: string;
}

export interface ParsedPortalLead {
  portal: PortalId;
  name?: string;
  phoneE164?: string;
  email?: string;
  projectNameGuess?: string;
}

// VERIFY: no real sample emails from any of these portals were available during this build.
// Sender-domain detection and label patterns below are a best guess — see
// packages/integrations/src/email/__fixtures__ and docs/verify.md. Capture real emails and
// add them as fixtures before relying on this in production.
const PORTAL_SENDER_PATTERNS: Array<{ portal: PortalId; pattern: RegExp }> = [
  { portal: "99ACRES", pattern: /99acres\.com/i },
  { portal: "MAGICBRICKS", pattern: /magicbricks\.com/i },
  { portal: "HOUSING", pattern: /housing\.com/i }
];

export function detectPortal(fromAddress: string): PortalId {
  for (const { portal, pattern } of PORTAL_SENDER_PATTERNS) {
    if (pattern.test(fromAddress)) return portal;
  }
  return "OTHER";
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(td|tr|p|div|br|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const LABEL_PATTERNS: Record<"name" | "phone" | "email" | "project", RegExp[]> = {
  name: [/name\s*[:\-]\s*(.+)/i, /buyer\s*name\s*[:\-]\s*(.+)/i, /customer\s*name\s*[:\-]\s*(.+)/i],
  phone: [/mobile\s*(?:no\.?|number)?\s*[:\-]\s*([+\d][\d \-]{6,})/i, /phone\s*(?:no\.?|number)?\s*[:\-]\s*([+\d][\d \-]{6,})/i, /contact\s*(?:no\.?|number)?\s*[:\-]\s*([+\d][\d \-]{6,})/i],
  email: [/email\s*(?:id)?\s*[:\-]\s*([\w.+-]+@[\w-]+\.[\w.-]+)/i],
  project: [/project\s*(?:name)?\s*[:\-]\s*(.+)/i, /property\s*(?:name)?\s*[:\-]\s*(.+)/i]
};

function extractByLabel(lines: string[], field: keyof typeof LABEL_PATTERNS): string | undefined {
  for (const line of lines) {
    for (const pattern of LABEL_PATTERNS[field]) {
      const match = pattern.exec(line);
      if (match?.[1]) return match[1].trim();
    }
  }
  return undefined;
}

function fallbackExtractPhone(body: string): string | undefined {
  const candidates = body.match(/(?:\+?91[\s-]?)?[6-9]\d{9}/g) ?? [];
  for (const candidate of candidates) {
    const normalized = normalizeIndianMobile(candidate);
    if (normalized.ok) return candidate;
  }
  return undefined;
}

function fallbackExtractEmail(body: string): string | undefined {
  const match = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(body);
  return match?.[0];
}

export function parsePortalEmail(input: InboundPortalEmail): ParsedPortalLead {
  const portal = detectPortal(input.from);
  const plainFromHtml = input.html ? stripHtmlTags(input.html) : "";
  const combinedBody = [input.text ?? "", plainFromHtml].filter(Boolean).join("\n");
  const rawLines = combinedBody.split("\n").map((l) => l.trim()).filter(Boolean);
  // HTML tables split "Label:" and its value into separate <td> cells, which become separate
  // lines after stripping tags. Merge a bare "Label:" line with the line right after it so the
  // same label/value regexes work for both plain-text and HTML-table sources.
  const lines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!;
    if (/:$/.test(line) && i + 1 < rawLines.length) {
      lines.push(`${line} ${rawLines[i + 1]}`);
    } else {
      lines.push(line);
    }
  }

  const rawName = extractByLabel(lines, "name");
  const rawPhone = extractByLabel(lines, "phone") ?? fallbackExtractPhone(combinedBody);
  const rawEmail = extractByLabel(lines, "email") ?? fallbackExtractEmail(combinedBody);
  const projectNameGuess = extractByLabel(lines, "project");

  const normalizedPhone = rawPhone ? normalizeIndianMobile(rawPhone) : { ok: false as const, reason: "EMPTY" as const };

  return {
    portal,
    name: rawName,
    phoneE164: normalizedPhone.ok ? normalizedPhone.e164 : undefined,
    email: rawEmail,
    projectNameGuess
  };
}
