import { SectionTitle, StatusBadge } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardAction } from "@/components/ui/card";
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
    <Card role="region" aria-labelledby="api-title" className="max-w-xl">
      <CardHeader>
        <SectionTitle id="api-title">Campaign API</SectionTitle>
        <CardAction>
          <StatusBadge status={state} className={state}>
            {label}
          </StatusBadge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">{detail}</p>
        {state !== "checking" && (
          <form action="/status" method="get">
            <Button type="submit">Check connection again</Button>
          </form>
        )}
      </CardContent>
    </Card>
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
