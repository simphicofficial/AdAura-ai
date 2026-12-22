/**
 * Paddle.js, loaded once from Paddle's CDN and only on the Billing screen (D52). The client token
 * is public by design; it can open a checkout for a transaction the API created and nothing else.
 * AdAura is sandbox-only, so the environment is fixed to sandbox unless told otherwise.
 */

type PaddleEvent = { name?: string };
type PaddleJs = {
  Environment: { set(environment: "sandbox" | "production"): void };
  Initialize(options: { token: string; eventCallback?: (event: PaddleEvent) => void }): void;
  Checkout: { open(options: { transactionId: string }): void };
};

declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

const SCRIPT = "https://cdn.paddle.com/paddle/v2/paddle.js";
const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN ?? "";

export const checkoutConfigured = token.startsWith("test_");

let loading: Promise<PaddleJs> | null = null;
let listener: ((event: PaddleEvent) => void) | null = null;

function load(): Promise<PaddleJs> {
  if (loading) return loading;
  loading = new Promise<PaddleJs>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => {
      const paddle = window.Paddle;
      if (!paddle) return reject(new Error("paddle_missing"));
      paddle.Environment.set("sandbox");
      paddle.Initialize({ token, eventCallback: (event) => listener?.(event) });
      resolve(paddle);
    };
    script.onerror = () => {
      loading = null;
      reject(new Error("paddle_unreachable"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Opens Paddle's checkout overlay for a transaction. `onFinished` runs once when the buyer
 * completes the payment or closes the overlay; either way only the webhook grants anything, so
 * the screen then waits for AdAura to confirm.
 */
export async function openCheckout(transactionId: string, onFinished: (completed: boolean) => void): Promise<void> {
  const paddle = await load();
  let done = false;
  listener = (event) => {
    if (done) return;
    if (event.name === "checkout.completed" || event.name === "checkout.closed") {
      done = true;
      onFinished(event.name === "checkout.completed");
    }
  };
  paddle.Checkout.open({ transactionId });
}
