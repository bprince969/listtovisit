import { randomUUID } from "node:crypto";
import type { PublishPostInput, PublishResult, PublishVideoInput, SendWhatsAppHandoffInput, SocialMessagingProvider, SocialPublishProvider } from "./types.ts";

export class FakeSocialPublishProvider implements SocialPublishProvider {
  readonly name = "fake";
  readonly publishedVideos: { channel: "FACEBOOK" | "INSTAGRAM"; input: PublishVideoInput; externalPostId: string }[] = [];
  readonly published: { channel: "FACEBOOK" | "INSTAGRAM"; input: PublishPostInput; externalPostId: string }[] = [];

  async publishFacebookPost(input: PublishPostInput): Promise<PublishResult> {
    const externalPostId = `fake_fb_${randomUUID()}`;
    this.published.push({ channel: "FACEBOOK", input, externalPostId });
    return { externalPostId };
  }

  async publishInstagramPost(input: PublishPostInput): Promise<PublishResult> {
    const externalPostId = `fake_ig_${randomUUID()}`;
    this.published.push({ channel: "INSTAGRAM", input, externalPostId });
    return { externalPostId };
  }

  async publishFacebookVideo(input: PublishVideoInput): Promise<PublishResult> {
    const externalPostId = `fake_fb_video_${randomUUID()}`;
    this.publishedVideos.push({ channel: "FACEBOOK", input, externalPostId });
    return { externalPostId };
  }

  async publishInstagramReel(input: PublishVideoInput): Promise<PublishResult> {
    const externalPostId = `fake_ig_reel_${randomUUID()}`;
    this.publishedVideos.push({ channel: "INSTAGRAM", input, externalPostId });
    return { externalPostId };
  }
}

export class FakeSocialMessagingProvider implements SocialMessagingProvider {
  readonly name = "fake";
  readonly sent: SendWhatsAppHandoffInput[] = [];

  async sendWhatsAppHandoff(input: SendWhatsAppHandoffInput): Promise<{ messageId: string }> {
    this.sent.push(input);
    return { messageId: `fake_social_msg_${randomUUID()}` };
  }
}
