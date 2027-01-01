import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  // A tab opened again within 30 seconds is shown at once, without asking the server. A change made here must
  // still show everywhere: its action calls revalidatePath, which lets go of every kept page, or the screen
  // moves on with openFresh (components/app/fresh-link.tsx).
  experimental: { staleTimes: { dynamic: 30 } },
};

export default config;
