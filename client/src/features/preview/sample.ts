/**
 * Sample data for the screens whose API is not connected yet (P3 creative screens, publishing,
 * performance, accounts and billing). Every value here is illustrative. Replace each import with
 * the matching API read when the backend route is wired; the shapes follow DATA-AND-API.md loosely.
 */

/** Credit prices per operation (D23 rates and the P3 pricing in the README). */
export const rates = {
  plan: 1,
  model: 4,
  fitting: 4,
  visual: 2,
  rewrite: 1,
  instruction: 2,
  replacement: 3,
} as const;

export const sampleImages = {
  flatlay: "/sample/flatlay.webp",
  editorial: "/sample/editorial.webp",
  studio: "/sample/studio.webp",
  model: "/sample/model.webp",
} as const;

export type ProductImage = { id: string; src: string; name: string; status: "ready" | "checking" | "rejected"; note?: string };

export const productImages: ProductImage[] = [
  { id: "img-1", src: sampleImages.flatlay, name: "emerald-flatlay.jpg", status: "ready" },
  { id: "img-2", src: sampleImages.studio, name: "emerald-front.jpg", status: "ready" },
];

export type SampleModel = {
  id: string;
  name: string;
  source: "upload" | "generated";
  status: "ready" | "generating" | "failed";
  src?: string;
  detail: string;
  failure?: string;
};

export const sampleModels: SampleModel[] = [
  { id: "m-1", name: "Areeba", source: "generated", status: "ready", src: sampleImages.model, detail: "Standing · front view" },
  { id: "m-2", name: "Studio model 2", source: "generated", status: "generating", detail: "Standing · three-quarter view" },
  {
    id: "m-3",
    name: "Own photo",
    source: "upload",
    status: "failed",
    detail: "Uploaded photo",
    failure: "The photo is too dark to use. Try one taken in daylight.",
  },
];

export type Fitting = { id: string; version: number; src: string; status: "ready" | "accepted" | "rejected"; createdAt: string };

export const earlierFittings: Fitting[] = [
  { id: "f-1", version: 1, src: sampleImages.studio, status: "rejected", createdAt: "2026-12-10T10:12:00Z" },
];

export type Treatment = "lifestyle" | "studio" | "promotional";

export const treatments: { id: Treatment; label: string; hint: string }[] = [
  { id: "lifestyle", label: "Lifestyle", hint: "Your product in a real setting" },
  { id: "studio", label: "Studio", hint: "Clean backdrop, product first" },
  { id: "promotional", label: "Promotional", hint: "Room for a price or offer" },
];

export type Review = {
  score: number;
  reason: string;
  recommendation: { text: string; operation: "instruction" | "rewrite" | "none"; credits: number };
};

export type Visual = {
  id: string;
  slot: number;
  treatment: Treatment;
  version: number;
  src: string | null;
  status: "ready" | "missing" | "working";
  review?: Review | "pending";
};

export const visuals: Visual[] = [
  {
    id: "v-1",
    slot: 1,
    treatment: "lifestyle",
    version: 2,
    src: sampleImages.editorial,
    status: "ready",
    review: {
      score: 8,
      reason: "The garment is sharp and the courtyard suits the brand's warm, elegant voice.",
      recommendation: { text: "Lift the shadows on the dupatta so the embroidery reads at small sizes.", operation: "instruction", credits: rates.instruction },
    },
  },
  {
    id: "v-2",
    slot: 2,
    treatment: "lifestyle",
    version: 1,
    src: sampleImages.studio,
    status: "ready",
    review: {
      score: 7,
      reason: "Clear product, but the plain backdrop feels less like the lifestyle brief.",
      recommendation: { text: "Place the model in a softly lit interior to match the lifestyle direction.", operation: "instruction", credits: rates.instruction },
    },
  },
  { id: "v-3", slot: 3, treatment: "lifestyle", version: 1, src: sampleImages.flatlay, status: "ready", review: "pending" },
  { id: "v-4", slot: 4, treatment: "lifestyle", version: 0, src: null, status: "missing" },
];

export type CopyVariant = {
  id: string;
  label: string;
  tone: string;
  language: string;
  version: number;
  headline: string;
  primary: string;
  description: string;
  hashtags: string[];
  cta: string;
  review?: Review;
};

export const copyVariants: CopyVariant[] = [
  {
    id: "t-1",
    label: "Text 1",
    tone: "Elegant & warm",
    language: "Roman Urdu",
    version: 1,
    headline: "Har lamha, kuch khaas.",
    primary: "Narm chiffon, bareek karhai aur emerald ka haseen rang. Nayi collection ke saath apna andaaz nikhaarein.",
    description: "Chiffon suit · ready to ship",
    hashtags: ["#EmeraldEdit", "#NewCollection"],
    cta: "Shop now",
    review: {
      score: 9,
      reason: "Warm, on-voice and within Facebook Feed length limits.",
      recommendation: { text: "Mention the delivery promise in the description.", operation: "rewrite", credits: rates.rewrite },
    },
  },
  {
    id: "t-2",
    label: "Text 2",
    tone: "Confident & expressive",
    language: "English",
    version: 1,
    headline: "Emerald, made to be noticed.",
    primary: "Soft chiffon, fine hand-finished embroidery and a colour that carries the evening. Meet the new collection.",
    description: "Embroidered chiffon three-piece",
    hashtags: ["#EmeraldEdit"],
    cta: "Learn more",
  },
  {
    id: "t-3",
    label: "Text 3",
    tone: "Elegant & warm",
    language: "Urdu",
    version: 1,
    headline: "ہر لمحہ، کچھ خاص",
    primary: "نرم شفون، باریک کڑھائی اور زمرد کا خوبصورت رنگ۔ نئی کلیکشن کے ساتھ اپنا انداز نکھاریں۔",
    description: "کڑھائی والا شفون تھری پیس",
    hashtags: ["#EmeraldEdit"],
    cta: "Shop now",
  },
];

export type HistoryEntry = { version: number; what: string; who: string; when: string; current?: boolean };

export const visualHistory: HistoryEntry[] = [
  { version: 2, what: "Changed with an instruction: “warmer light on the arch”", who: "Hina (Editor)", when: "2026-12-11T09:40:00Z", current: true },
  { version: 1, what: "Generated in the lifestyle set", who: "AdAura", when: "2026-12-11T09:02:00Z" },
];

export const precheck = {
  overall: 8,
  rows: [
    { label: "Brand consistency", tone: "success" as const, status: "Matches", text: "Colours, tone and Roman Urdu copy follow brand version v3." },
    { label: "Format suitability", tone: "success" as const, status: "Ready", text: "4:5 at 1080 × 1350. Headline 22 of 40 characters." },
    {
      label: "Policy pre-check",
      tone: "warning" as const,
      status: "Advice",
      text: "“Ready to ship” is a delivery claim. Make sure it is true for every order. AdAura's advice, not Meta's decision.",
    },
  ],
};

export const adAccounts = [
  {
    id: "acc-1",
    name: "Zariya Fashion · Main",
    externalId: "act_94820133",
    currency: "PKR",
    timezone: "Asia/Karachi",
    page: "Zariya Official",
    status: "connected" as const,
    checked: "2026-12-11T08:45:00Z",
  },
  {
    id: "acc-2",
    name: "Zariya Bridal",
    externalId: "act_77319022",
    currency: "PKR",
    timezone: "Asia/Karachi",
    page: "Zariya Bridal",
    status: "expired" as const,
    checked: "2026-12-09T17:10:00Z",
  },
];

export const publishSteps = [
  { key: "validate", label: "Checked the approved package", detail: "Selection and plan match approval G2" },
  { key: "campaign", label: "Created the Meta campaign", detail: "Campaign 120210441902760133" },
  { key: "adset", label: "Created the ad set", detail: "Facebook Feed only · daily budget PKR 4,000" },
  { key: "creative", label: "Uploaded the image and text", detail: "Creative 120210441902990133" },
  { key: "ad", label: "Created the ad", detail: "Sent for Meta's review" },
];

export const performance = {
  range: "4–10 Dec 2026",
  retrieved: "2026-12-11T08:45:00Z",
  currency: "PKR",
  kpis: [
    { label: "Impressions", value: 48210, change: 14.2 },
    { label: "Reach", value: 31400, change: 9.1 },
    { label: "Clicks", value: 1180, change: -5.8 },
    { label: "Ad spend", value: 28500, money: true },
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
    { name: "Lifestyle courtyard", campaign: "Autumn edit · Emerald", src: sampleImages.editorial, ctr: 2.85, cpc: 19.4, signal: "strong" as const },
    { name: "Studio front", campaign: "Autumn edit · Emerald", src: sampleImages.studio, ctr: 1.3, cpc: 38.2, signal: "decline" as const },
    { name: "Flat lay", campaign: "Winter textures", src: sampleImages.flatlay, ctr: null, cpc: null, signal: "new" as const },
  ],
};

export const budgetProposal = {
  expires: "2026-12-13T19:00:00Z",
  rows: [
    { campaign: "Autumn edit · Emerald", current: 4000, proposed: 5000, cpc: 24.15 },
    { campaign: "Winter textures", current: 3000, proposed: 2000, cpc: 41.8 },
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

export type Notice = {
  id: string;
  kind: "approval" | "occasion" | "job" | "decline" | "billing" | "account";
  title: string;
  body: string;
  when: string;
  href: string;
  action: string;
  unread?: boolean;
};

export const notices: Notice[] = [
  {
    id: "n-1",
    kind: "approval",
    title: "A plan is waiting for your approval",
    body: "Autumn edit · Emerald, version 2. Approving spends nothing.",
    when: "2026-12-11T09:10:00Z",
    href: "/campaigns?status=approval",
    action: "Review plans",
    unread: true,
  },
  {
    id: "n-2",
    kind: "decline",
    title: "One ad is losing clicks",
    body: "Studio front: click-through rate fell from 2.2% to 1.3% against the previous 7 days.",
    when: "2026-12-11T08:50:00Z",
    href: "/performance",
    action: "See the evidence",
    unread: true,
  },
  {
    id: "n-3",
    kind: "account",
    title: "Zariya Bridal needs reconnecting",
    body: "Its Meta authorization expired. Publishing to it is blocked until you reconnect.",
    when: "2026-12-10T17:10:00Z",
    href: "/accounts",
    action: "Reconnect",
    unread: true,
  },
  {
    id: "n-4",
    kind: "job",
    title: "Visuals and text are ready",
    body: "3 of 4 visuals and 3 texts for Autumn edit · Emerald. One visual can be generated again.",
    when: "2026-12-10T12:30:00Z",
    href: "/campaigns",
    action: "Open the campaign",
  },
  {
    id: "n-5",
    kind: "occasion",
    title: "New Year is in 21 days",
    body: "Start by 18 Dec 2026 to build momentum before the day.",
    when: "2026-12-11T00:00:00Z",
    href: "/occasions",
    action: "View calendar",
  },
  {
    id: "n-6",
    kind: "billing",
    title: "116 credits left this month",
    body: "Your Growth plan renews on 24 Dec 2026. Top-ups are spent after monthly credits.",
    when: "2026-12-09T10:00:00Z",
    href: "/billing",
    action: "See usage",
  },
];
