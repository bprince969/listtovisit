import type { PublishPostInput, PublishResult, PublishVideoInput, SendWhatsAppHandoffInput, SocialMessagingProvider, SocialPublishProvider } from "./types.ts";

export interface MetaSocialPublishConfig {
  graphVersion: string;
}

/** Instagram processes a video before it can be published, usually within a minute or two. */
const REEL_CHECK_MS = 5_000;
const REEL_MAX_CHECKS = 60;

interface GraphErrorBody {
  error?: { message?: string };
}

async function graphPost<T>(url: string, params: Record<string, string>): Promise<T> {
  const body = new URLSearchParams(params);
  const response = await fetch(url, { method: "POST", body });
  const json = (await response.json()) as T & GraphErrorBody;
  if (!response.ok || json.error) {
    throw new Error(`Meta Graph API call failed: ${json.error?.message ?? response.statusText}`);
  }
  return json;
}

/**
 * VERIFY: every request shape below is built from Meta's public Graph API / Content Publishing
 * API docs, not confirmed against a real Page/Instagram Business account — see docs/verify.md.
 */
export class MetaGraphSocialPublishProvider implements SocialPublishProvider {
  readonly name = "meta-graph";

  constructor(private readonly config: MetaSocialPublishConfig) {}

  private base(path: string): string {
    return `https://graph.facebook.com/${this.config.graphVersion}${path}`;
  }

  async publishFacebookPost(input: PublishPostInput): Promise<PublishResult> {
    const { accessToken, externalAccountId, imageUrls, caption } = input;
    if (imageUrls.length === 0) throw new Error("publishFacebookPost requires at least one image");

    if (imageUrls.length === 1) {
      const result = await graphPost<{ id: string; post_id?: string }>(this.base(`/${externalAccountId}/photos`), {
        url: imageUrls[0]!,
        caption,
        access_token: accessToken
      });
      return { externalPostId: result.post_id ?? result.id };
    }

    const mediaFbids: string[] = [];
    for (const url of imageUrls) {
      const uploaded = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/photos`), {
        url,
        published: "false",
        access_token: accessToken
      });
      mediaFbids.push(uploaded.id);
    }
    const post = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/feed`), {
      message: caption,
      attached_media: JSON.stringify(mediaFbids.map((id) => ({ media_fbid: id }))),
      access_token: accessToken
    });
    return { externalPostId: post.id };
  }

  async publishInstagramPost(input: PublishPostInput): Promise<PublishResult> {
    const { accessToken, externalAccountId, imageUrls, caption } = input;
    if (imageUrls.length === 0) throw new Error("publishInstagramPost requires at least one image");
    if (imageUrls.length > 10) throw new Error("Instagram carousels support at most 10 images");

    let creationId: string;
    if (imageUrls.length === 1) {
      const container = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media`), {
        image_url: imageUrls[0]!,
        caption,
        access_token: accessToken
      });
      creationId = container.id;
    } else {
      const childIds: string[] = [];
      for (const url of imageUrls) {
        const child = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media`), {
          image_url: url,
          is_carousel_item: "true",
          access_token: accessToken
        });
        childIds.push(child.id);
      }
      const container = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media`), {
        media_type: "CAROUSEL",
        children: childIds.join(","),
        caption,
        access_token: accessToken
      });
      creationId = container.id;
    }

    const published = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media_publish`), {
      creation_id: creationId,
      access_token: accessToken
    });
    return { externalPostId: published.id };
  }

  async publishFacebookVideo(input: PublishVideoInput): Promise<PublishResult> {
    const result = await graphPost<{ id: string }>(this.base(`/${input.externalAccountId}/videos`), {
      file_url: input.videoUrl,
      description: input.caption,
      access_token: input.accessToken
    });
    return { externalPostId: result.id };
  }

  async publishInstagramReel(input: PublishVideoInput): Promise<PublishResult> {
    const { accessToken, externalAccountId, videoUrl, caption } = input;
    const container = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media`), {
      media_type: "REELS",
      video_url: videoUrl,
      caption,
      access_token: accessToken
    });
    for (let check = 1; ; check++) {
      const response = await fetch(`${this.base(`/${container.id}`)}?${new URLSearchParams({ fields: "status_code,status", access_token: accessToken })}`);
      const body = (await response.json()) as { status_code?: string; status?: string } & GraphErrorBody;
      if (!response.ok || body.error) throw new Error(`Meta Graph API call failed: ${body.error?.message ?? response.statusText}`);
      if (body.status_code === "FINISHED") break;
      if (body.status_code === "ERROR" || body.status_code === "EXPIRED") throw new Error(`Instagram couldn't use this video. ${body.status ?? ""}`.trim());
      if (check >= REEL_MAX_CHECKS) throw new Error("Instagram took too long to process this video. Please try again.");
      await new Promise((resolve) => setTimeout(resolve, REEL_CHECK_MS));
    }
    const published = await graphPost<{ id: string }>(this.base(`/${externalAccountId}/media_publish`), { creation_id: container.id, access_token: accessToken });
    return { externalPostId: published.id };
  }
}

/**
 * VERIFY: the Messenger/Instagram Send API button-template shape below is built from Meta's
 * public Platform docs, not confirmed against a real Page/Instagram account — see
 * docs/verify.md. Same endpoint and token model serves both Facebook Pages and Instagram
 * Business accounts (the id is a Page id for one, an IG Business Account id for the other).
 */
export class MetaGraphSocialMessagingProvider implements SocialMessagingProvider {
  readonly name = "meta-graph";

  constructor(private readonly config: MetaSocialPublishConfig) {}

  async sendWhatsAppHandoff(input: SendWhatsAppHandoffInput): Promise<{ messageId: string }> {
    const result = await graphPost<{ message_id: string }>(
      `https://graph.facebook.com/${this.config.graphVersion}/${input.pageOrIgAccountId}/messages`,
      {
        recipient: JSON.stringify({ id: input.recipientId }),
        message: JSON.stringify({
          attachment: {
            type: "template",
            payload: {
              template_type: "button",
              text: input.bodyText,
              buttons: [{ type: "web_url", url: input.whatsappDeepLink, title: input.buttonTitle }]
            }
          }
        }),
        access_token: input.accessToken
      }
    );
    return { messageId: result.message_id };
  }
}
