export interface FacebookPublicConfig {
  whatsappLiveMode: boolean;
  appId: string;
  graphVersion: string;
  embeddedSignupConfigId: string;
}

interface FacebookLoginResponse {
  authResponse?: { code?: string };
  status?: string;
}

interface FacebookSdk {
  init(opts: { appId: string; version: string; xfbml?: boolean; cookie?: boolean }): void;
  login(
    callback: (response: FacebookLoginResponse) => void,
    options: { config_id: string; response_type: string; override_default_response_type: boolean; extras?: unknown }
  ): void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

let sdkLoadPromise: Promise<FacebookSdk> | null = null;

function loadFacebookSdk(appId: string, graphVersion: string): Promise<FacebookSdk> {
  if (typeof window === "undefined") return Promise.reject(new Error("Facebook SDK requires a browser"));
  if (window.FB) return Promise.resolve(window.FB);
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, version: graphVersion, xfbml: false, cookie: false });
      resolve(window.FB!);
    };
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.defer = true;
    script.onerror = () => reject(new Error("Failed to load Facebook's JS SDK"));
    document.body.appendChild(script);
  });
  return sdkLoadPromise;
}

export interface EmbeddedSignupResult {
  code: string;
  wabaId?: string;
  phoneNumberId?: string;
  redirectUri: string;
}

interface WaEmbeddedSignupMessage {
  type?: string;
  event?: "FINISH" | "CANCEL" | "ERROR";
  data?: { waba_id?: string; phone_number_id?: string; business_id?: string };
}

/**
 * Opens Meta's real WhatsApp Embedded Signup popup. Combines two separate channels Meta uses:
 * the FB.login callback (gives only `code`) and a `window` postMessage of type
 * "WA_EMBEDDED_SIGNUP" the popup fires on completion (gives the WABA/phone IDs directly, so the
 * backend doesn't have to guess them from the exchanged token's debug_token scopes).
 */
export async function runWhatsAppEmbeddedSignup(config: FacebookPublicConfig): Promise<EmbeddedSignupResult> {
  const FB = await loadFacebookSdk(config.appId, config.graphVersion);

  let sessionInfo: { wabaId?: string; phoneNumberId?: string } = {};
  const onMessage = (event: MessageEvent) => {
    if (!event.origin.endsWith("facebook.com")) return;
    let parsed: WaEmbeddedSignupMessage;
    try {
      parsed = JSON.parse(event.data as string);
    } catch {
      return;
    }
    if (parsed.type !== "WA_EMBEDDED_SIGNUP") return;
    if (parsed.event === "FINISH" && parsed.data) {
      sessionInfo = { wabaId: parsed.data.waba_id, phoneNumberId: parsed.data.phone_number_id };
    }
  };
  window.addEventListener("message", onMessage);

  // Per Meta's JS SDK docs, response_type: "code" implicitly binds the returned code to the
  // current page's URL as its redirect_uri — the server-side token exchange must echo this
  // exact value back or Graph API rejects the code (OAuthException subcode 36008).
  const redirectUri = window.location.origin + window.location.pathname;

  try {
    return await new Promise<EmbeddedSignupResult>((resolve, reject) => {
      FB.login(
        (response) => {
          const code = response.authResponse?.code;
          if (code) resolve({ code, redirectUri, ...sessionInfo });
          else reject(new Error("WhatsApp signup was cancelled or didn't complete."));
        },
        {
          config_id: config.embeddedSignupConfigId,
          response_type: "code",
          override_default_response_type: true,
          extras: { setup: {} }
        }
      );
    });
  } finally {
    window.removeEventListener("message", onMessage);
  }
}
