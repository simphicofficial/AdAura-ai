import { defineConfig } from "@playwright/test";

const host = "127.0.0.1";
const apiOrigin = process.env.ADAURA_API_ORIGIN ?? `http://${host}:8000`;

function webServer(port: number, origin: string) {
  return {
    command: `node node_modules/next/dist/bin/next start --hostname ${host} --port ${port}`,
    env: { ADAURA_API_ORIGIN: origin },
    url: `http://${host}:${port}`,
  };
}

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: `http://${host}:3107`,
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: [
    webServer(3107, apiOrigin),
    // Port 1 is blocked by Fetch, so this instance always exercises the failure state.
    webServer(3108, `http://${host}:1`),
  ],
});
