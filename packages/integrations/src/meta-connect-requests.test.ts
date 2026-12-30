import { afterEach, describe, expect, it, vi } from "vitest";
import { MetaGraphOAuthProvider } from "./meta/oauth.ts";
import { WhatsAppCloudApiProvider } from "./whatsapp/cloud-api.ts";

const whatsapp = new WhatsAppCloudApiProvider({ graphVersion: "v1", appId: "a", appSecret: "s" });
const meta = new MetaGraphOAuthProvider({ graphVersion: "v1", appId: "a", appSecret: "s", redirectUri: "r" });
const creds = { phoneNumberId: "123", accessToken: "t" };

function mockGraph(...responses: Array<[number, unknown]>) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const [status, body] of responses) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
afterEach(() => vi.unstubAllGlobals());

describe("registerPhoneNumber", () => {
  it("registers a number that isn't connected yet", async () => {
    const fetchMock = mockGraph([200, { status: "PENDING" }], [200, { success: true }]);
    await whatsapp.registerPhoneNumber(creds, "012345");
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe("https://graph.facebook.com/v1/123/register");
    expect(init!.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({ messaging_product: "whatsapp", pin: "012345" });
  });

  it("leaves a connected number alone", async () => {
    const fetchMock = mockGraph([200, { status: "CONNECTED" }]);
    await whatsapp.registerPhoneNumber(creds, "012345");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("explains what to do when the number already has a different PIN", async () => {
    mockGraph([200, { status: "PENDING" }], [400, { error: { code: 133005, message: "PIN incorrect" } }]);
    await expect(whatsapp.registerPhoneNumber(creds, "012345")).rejects.toThrow("turn off two-step verification");
  });
});

describe("subscribePageToWebhooks", () => {
  it("subscribes to leads and messages with the Page token", async () => {
    const fetchMock = mockGraph([200, { success: true }]);
    await meta.subscribePageToWebhooks("55", "page-token");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://graph.facebook.com/v1/55/subscribed_apps");
    expect(init!.headers).toMatchObject({ Authorization: "Bearer page-token" });
    expect(JSON.parse(init!.body as string)).toEqual({ subscribed_fields: ["leadgen", "messages"] });
  });

  it("fails when Facebook refuses", async () => {
    mockGraph([403, { error: { message: "missing permission" } }]);
    await expect(meta.subscribePageToWebhooks("55", "x")).rejects.toThrow("missing permission");
  });
});
