interface CheckoutOptions {
  key: string;
  name: string;
  description: string;
  subscription_id?: string;
  order_id?: string;
  prefill: { email?: string };
  handler: () => void;
  modal: { ondismiss: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open: () => void };
  }
}

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Couldn't load the payment window. Check your connection or ad blocker, then try again."));
    };
    document.body.appendChild(script);
  });
}

/** Opens Razorpay's payment window. Resolves true once the customer has paid, false if they close it. */
export async function openCheckout(input: { keyId: string; description: string; email: string | null; subscriptionId?: string; orderId?: string }): Promise<boolean> {
  await loadScript();
  return new Promise((resolve) => {
    new window.Razorpay!({
      key: input.keyId,
      name: "ListToVisit",
      description: input.description,
      subscription_id: input.subscriptionId,
      order_id: input.orderId,
      prefill: { email: input.email ?? undefined },
      handler: () => resolve(true),
      modal: { ondismiss: () => resolve(false) }
    }).open();
  });
}
