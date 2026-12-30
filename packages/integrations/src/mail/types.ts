export interface MailProvider {
  readonly name: string;
  sendMagicLink(toEmail: string, link: string): Promise<void>;
}
