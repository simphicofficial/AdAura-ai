import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// The identity tests read the same Clerk keys as the app. CI passes them as secrets instead.
if (existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}
process.env.CLERK_PUBLISHABLE_KEY ??= process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

// Next.js forwards proxied requests to "localhost", so the web server must listen there.
const host = "localhost";
const apiOrigin = process.env.ADAURA_API_ORIGIN ?? "http://127.0.0.1:8000";
const stubApiPort = 8109;

function webServer(port: number, origin: string) {
  return {
    command: `node node_modules/next/dist/bin/next start --hostname ${host} --port ${port}`,
    env: { ADAURA_API_ORIGIN: origin },
    url: `http://${host}:${port}`,
  };
}

export default defineConfig({
  testDir: "./tests/e2e",
  // The stub-backed specs share one in-memory stub API, so spec files must not run at once.
  workers: 1,
  // The desk waits on FastAPI, which reaches Supabase Cloud and, on a first login, Clerk.
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://${host}:3107`,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    // Kept only for failed tests (in test-results/); CI uploads them as an artifact.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /global\.setup\.ts/ },
    { name: "app", dependencies: ["setup"] },
  ],
  webServer: [
    webServer(3107, apiOrigin),
    // Port 1 is blocked by Fetch, so this instance always exercises the failure state.
    webServer(3108, "http://127.0.0.1:1"),
    {
      command: `node tests/e2e/support/stub-api.mjs ${stubApiPort}`,
      url: `http://127.0.0.1:${stubApiPort}/health`,
    },
    // Talks to the stub API, whose first /v1/me answers 409 membership_pending.
    webServer(3109, `http://127.0.0.1:${stubApiPort}`),
  ],
});
