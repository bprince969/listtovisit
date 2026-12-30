import { createTransport, type Transporter } from "nodemailer";
import type { MailProvider } from "./types.ts";

export interface SmtpMailConfig {
  host: string;
  port: number;
  from: string;
  user?: string;
  password?: string;
}

/** Without a user this is plain SMTP, for Mailpit (docker-compose) in local dev. */
export class SmtpMailProvider implements MailProvider {
  readonly name = "smtp";
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: SmtpMailConfig) {
    this.transporter = createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      // Never send the mailbox password unencrypted.
      requireTLS: Boolean(config.user),
      auth: config.user ? { user: config.user, pass: config.password ?? "" } : undefined
    });
    this.from = config.from;
  }

  async sendMagicLink(toEmail: string, link: string): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: toEmail,
      subject: "Your ListToVisit sign-in link",
      text: `Click to sign in: ${link}\n\nThis link expires in 15 minutes.`,
      html: `<p>Click to sign in: <a href="${link}">${link}</a></p><p>This link expires in 15 minutes.</p>`
    });
  }
}
