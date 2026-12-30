import type { MailProvider } from "./types.ts";

/** Logs the magic link instead of sending real email — used outside DEMO_MODE when no SMTP is configured. */
export class ConsoleMailProvider implements MailProvider {
  readonly name = "console";
  readonly sentLinks: Array<{ toEmail: string; link: string }> = [];

  async sendMagicLink(toEmail: string, link: string): Promise<void> {
    this.sentLinks.push({ toEmail, link });
    // eslint-disable-next-line no-console
    console.log(`[mail:console] magic link for ${toEmail}: ${link}`);
  }
}
