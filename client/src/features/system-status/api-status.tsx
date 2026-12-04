import { getApiClient } from "@/server/api";

type ApiState = "connected" | "unavailable" | "checking";

const states = {
  connected: { label: "Connected", detail: "The web app reached the campaign API." },
  unavailable: { label: "Unavailable", detail: "Start the FastAPI service, then check the connection again." },
  checking: { label: "Checking", detail: "Waiting for the campaign API to respond." },
} satisfies Record<ApiState, { label: string; detail: string }>;

export function ApiStatusCard({ state }: { state: ApiState }) {
  const { label, detail } = states[state];

  return (
    <section className="status-card" aria-labelledby="api-title">
      <div className="status-heading">
        <h2 id="api-title">Campaign API</h2>
        <span className={`status-badge ${state}`}>{label}</span>
      </div>
      <p>{detail}</p>
      {state !== "checking" && (
        <form action="/status" method="get">
          <button type="submit">Check connection again</button>
        </form>
      )}
    </section>
  );
}

export async function ApiStatus() {
  let state: ApiState = "unavailable";
  try {
    const { data } = await getApiClient().GET("/health", { signal: AbortSignal.timeout(3000) });
    if (data?.status === "ok" && data.service === "adaura-api") {
      state = "connected";
    }
  } catch {
    // A stopped service and a timeout both leave the check available to retry.
  }
  return <ApiStatusCard state={state} />;
}
