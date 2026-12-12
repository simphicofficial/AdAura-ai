/** Field definitions shared by the onboarding steps and the Brand profile editor (FR-016–018). */

export type FieldKind = "text" | "textarea" | "select" | "color" | "budget" | "market";

export type BrandField = {
  name: BrandFieldName;
  label: string;
  kind: FieldKind;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string; description?: string }[];
  /** Offer "Other" with a free-text box. Only for fields the API stores as free text. */
  otherLabel?: string;
  otherPlaceholder?: string;
};

export const brandFieldNames = [
  "brand_name",
  "fashion_category",
  "product_description",
  "target_audience",
  "primary_market",
  "copy_language",
  "brand_voice",
  "visual_treatment",
  "accent_color",
  "monthly_budget",
] as const;
export type BrandFieldName = (typeof brandFieldNames)[number];

const categories = ["Luxury prêt & unstitched", "Ready-to-wear", "Bridal & formal", "Modest wear", "Menswear", "Kidswear", "Accessories", "Footwear"];
const voices = [
  { value: "Elegant & warm", label: "Elegant & warm", description: "Graceful, inviting, a little poetic" },
  { value: "Confident & expressive", label: "Confident & expressive", description: "Bold claims, energetic calls to action" },
  { value: "Minimal & understated", label: "Minimal & understated", description: "Few words, quiet luxury" },
];

const plain = (values: string[]) => values.map((value) => ({ value, label: value }));

export type BrandStep = {
  id: 1 | 2 | 3 | 4;
  title: string;
  description: string;
  fields: BrandField[];
};

export const brandSteps: BrandStep[] = [
  {
    id: 1,
    title: "Brand essentials",
    description: "Introduce the brand and the products you advertise.",
    fields: [
      { name: "brand_name", label: "Brand name", kind: "text", placeholder: "e.g. Zariya Official" },
      {
        name: "fashion_category",
        label: "Fashion category",
        kind: "select",
        options: plain(categories),
        otherLabel: "Other category",
        otherPlaceholder: "e.g. Handloom shawls",
      },
      {
        name: "product_description",
        label: "Product description",
        kind: "textarea",
        placeholder: "What do you sell? What distinguishes your collection?",
      },
    ],
  },
  {
    id: 2,
    title: "Audience",
    description: "Define who your campaigns should reach.",
    fields: [
      {
        name: "target_audience",
        label: "Target audience",
        kind: "textarea",
        placeholder: "e.g. Women aged 22–45 shopping for occasion wear",
      },
      {
        name: "primary_market",
        label: "Primary market",
        kind: "market",
        placeholder: "Search a city, region or country",
        hint: "Add one or more places. Suggestions come from a built-in list; you can also type your own.",
      },
    ],
  },
  {
    id: 3,
    title: "Creative direction",
    description: "Choose the defaults for campaign copy and imagery.",
    fields: [
      {
        name: "copy_language",
        label: "Copy language",
        kind: "select",
        options: [
          { value: "roman_urdu", label: "Roman Urdu", description: "Urdu in Latin letters: “Naya collection aa gaya”" },
          { value: "english", label: "English", description: "Clear English copy" },
          { value: "urdu", label: "Urdu", description: "Urdu script, written right to left" },
        ],
      },
      {
        name: "brand_voice",
        label: "Brand voice",
        kind: "select",
        options: voices,
        otherLabel: "Other voice",
        otherPlaceholder: "e.g. Playful & witty",
      },
      {
        name: "visual_treatment",
        label: "Visual treatment",
        kind: "select",
        options: [
          { value: "lifestyle", label: "Lifestyle", description: "Outfits in real settings" },
          { value: "studio", label: "Studio", description: "Clean backdrop, product first" },
          { value: "promotional", label: "Promotional", description: "Offers, prices and bold text" },
        ],
      },
      { name: "accent_color", label: "Accent color (optional)", kind: "color" },
    ],
  },
  {
    id: 4,
    title: "Budget",
    description: "A planning figure for future campaigns.",
    fields: [
      {
        name: "monthly_budget",
        label: "Approximate monthly advertising budget",
        kind: "budget",
        placeholder: "e.g. 150000",
        hint: "Drag to a common amount or type an exact one. The currency comes from your ad account when you launch a campaign.",
      },
    ],
  },
];

export const defaultAccent = "#176b50";

/** The API names missing fields by key; the screens name them by label. */
export function labelOf(name: string): string {
  for (const step of brandSteps) {
    const found = step.fields.find((field) => field.name === name);
    if (found) return found.label.replace(" (optional)", "");
  }
  return name;
}

/** The first onboarding step that holds a still-missing required field. */
export function stepOfFirstMissing(missing: string[]): BrandStep["id"] | null {
  for (const step of brandSteps) {
    if (step.fields.some((field) => missing.includes(field.name))) return step.id;
  }
  return null;
}

export function clampStep(raw: string | undefined): BrandStep["id"] {
  const value = Number(raw);
  return (Number.isInteger(value) && value >= 1 && value <= 4 ? value : 1) as BrandStep["id"];
}
