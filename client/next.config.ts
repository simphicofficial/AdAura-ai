import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  // A tab opened again within 30 seconds is shown at once, without asking the server. A change made here
  // still shows everywhere: every action calls revalidatePath, which lets go of the kept pages.
  experimental: { staleTimes: { dynamic: 30 } },
};

export default config;
