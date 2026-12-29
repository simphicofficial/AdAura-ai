/**
 * Sample data for the screens whose API is not connected yet (publishing, performance,
 * accounts and billing). Every value here is illustrative. Replace each import with
 * the matching API read when the backend route is wired; the shapes follow DATA-AND-API.md loosely.
 */

/** The credit price of an ad replacement, not yet in the API. */
export const rates = { replacement: 3 } as const;

export const sampleImages = {
  flatlay: "/sample/flatlay.webp",
  editorial: "/sample/editorial.webp",
  studio: "/sample/studio.webp",
  model: "/sample/model.webp",
} as const;

/** The approved ad on the publishing preview. */
export const approvedAd = {
  src: sampleImages.editorial,
  copy: {
    language: "roman_urdu",
    headline: "Har lamha, kuch khaas.",
    primary_text: "Narm chiffon, bareek karhai aur emerald ka haseen rang. Nayi collection ke saath apna andaaz nikhaarein.",
    description: "Chiffon suit · ready to ship",
    hashtags: ["#EmeraldEdit", "#NewCollection"],
    cta: "Shop now",
  },
};

export const adAccounts = [
  {
    id: "acc-1",
    name: "Zariya Fashion · Main",
    externalId: "act_94820133",
    currency: "USD",
    timezone: "Asia/Karachi",
    page: "Zariya Official",
    status: "connected" as const,
    checked: "2026-12-11T08:45:00Z",
  },
  {
    id: "acc-2",
    name: "Zariya Bridal",
    externalId: "act_77319022",
    currency: "USD",
    timezone: "Asia/Karachi",
    page: "Zariya Bridal",
    status: "expired" as const,
    checked: "2026-12-09T17:10:00Z",
  },
];

export const publishSteps = [
  { key: "validate", label: "Checked the approved package", detail: "Selection and plan match approval G2" },
  { key: "campaign", label: "Created the Meta campaign", detail: "Campaign 120210441902760133" },
  { key: "adset", label: "Created the ad set", detail: "Facebook Feed only · daily budget $40" },
  { key: "creative", label: "Uploaded the image and text", detail: "Creative 120210441902990133" },
  { key: "ad", label: "Created the ad", detail: "Sent for Meta's review" },
];

export const performance = {
  range: "4–10 Dec 2026",
  retrieved: "2026-12-11T08:45:00Z",
  currency: "USD",
  kpis: [
    { label: "Impressions", value: 48210, change: 14.2 },
    { label: "Reach", value: 31400, change: 9.1 },
    { label: "Clicks", value: 1180, change: -5.8 },
    { label: "Ad spend", value: 285, money: true },
  ],
  daily: [
    { day: "4 Dec", clicks: 162, previous: 175 },
    { day: "5 Dec", clicks: 171, previous: 181 },
    { day: "6 Dec", clicks: 168, previous: 178 },
    { day: "7 Dec", clicks: 190, previous: 182 },
    { day: "8 Dec", clicks: 176, previous: 190 },
    { day: "9 Dec", clicks: 158, previous: 186 },
    { day: "10 Dec", clicks: 155, previous: 160 },
  ],
  creatives: [
    { name: "Lifestyle courtyard", campaign: "Autumn edit · Emerald", src: sampleImages.editorial, ctr: 2.85, cpc: 0.19, signal: "strong" as const },
    { name: "Studio front", campaign: "Autumn edit · Emerald", src: sampleImages.studio, ctr: 1.3, cpc: 0.38, signal: "decline" as const },
    { name: "Flat lay", campaign: "Winter textures", src: sampleImages.flatlay, ctr: null, cpc: null, signal: "new" as const },
  ],
};

export const budgetProposal = {
  expires: "2026-12-13T19:00:00Z",
  rows: [
    { campaign: "Autumn edit · Emerald", current: 40, proposed: 50, cpc: 0.24 },
    { campaign: "Winter textures", current: 30, proposed: 20, cpc: 0.42 },
  ],
};

export const billing = {
  plan: { id: "sandbox_growth", name: "Growth", renews: "2026-12-24", status: "active" as const },
  credits: { monthly: 400, used: 284, topUps: 50 },
  slots: { used: 6, total: 10 },
  accounts: { used: 2, total: 3 },
  plans: [
    { id: "sandbox_starter", name: "Starter", credits: 100, slots: 3, accounts: 1, blurb: "A focused start for one brand." },
    { id: "sandbox_growth", name: "Growth", credits: 400, slots: 10, accounts: 3, blurb: "Room for regular campaigns." },
  ],
  topUp: { id: "sandbox_top_up_50", credits: 50 },
  invoices: [
    { date: "2026-11-24", what: "Growth · monthly", status: "Paid (test)" },
    { date: "2026-11-30", what: "Top-up · 50 credits", status: "Paid (test)" },
    { date: "2026-10-24", what: "Growth · monthly", status: "Paid (test)" },
  ],
};
