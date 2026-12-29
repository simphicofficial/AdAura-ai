import type { components } from "@/server/api-schema";
import type { BrandFieldName } from "./fields";

type Fields = components["schemas"]["BrandResponse"]["fields"];
type Values = Record<string, string | string[]>;

/** The API keeps up to 80 characters of brand voice, so a line of the member's own is stored inside this wrapper. */
const OWN_VOICE = "Write like: ";
/** Opens the setup where it was left. Plain /onboarding sends a business that has started it to the dashboard. */
export const RESUME_SETUP = "/onboarding?resume=1";

export const OWN_LINE_MAX = 80 - OWN_VOICE.length;

const voices: Record<string, string> = { Warm: "Elegant & warm", Confident: "Confident & expressive", Minimal: "Minimal & understated" };
const languages: Record<string, string> = { English: "english", "Roman Urdu": "roman_urdu", Urdu: "urdu" };
const styles: Record<string, string> = { Lifestyle: "lifestyle", Studio: "studio", Promotional: "promotional" };
const nameOf = (names: Record<string, string>, stored?: string | null) => Object.keys(names).find((name) => names[name] === stored);

/** What each step asks for that every brand profile needs (FR-017), in the order it is asked. */
export const stepFields: { field: BrandFieldName; input: string; missing: string }[][] = [
  [
    { field: "fashion_category", input: "products", missing: "Choose at least one product category to continue." },
    { field: "product_description", input: "description", missing: "Describe what you sell to continue." },
  ],
  [
    { field: "brand_name", input: "brand", missing: "Enter your brand name to continue." },
    { field: "target_audience", input: "audience", missing: "Say who you want to reach to continue." },
    { field: "primary_market", input: "market", missing: "Enter your primary market to continue." },
    { field: "monthly_budget", input: "budget", missing: "Enter your monthly ad budget as a number to continue." },
  ],
  [
    { field: "copy_language", input: "language", missing: "Choose an ad language to continue." },
    { field: "brand_voice", input: "voice", missing: "Choose a brand voice to continue." },
    { field: "visual_treatment", input: "style", missing: "Choose a picture style to continue." },
  ],
];

/** The setup answers as the API stores them, for the steps up to and including `last`. */
export function toBrandFields(form: FormData, last: number): Partial<Record<BrandFieldName, string>> {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const line = text("caption");
  const budget = text("budget").replaceAll(",", "");
  const all: Partial<Record<BrandFieldName, string>> = {
    fashion_category: form.getAll("products").join(", "),
    product_description: text("description"),
    brand_name: text("brand"),
    target_audience: text("audience"),
    primary_market: text("market"),
    monthly_budget: /^\d{1,10}(\.\d{1,2})?$/.test(budget) && Number(budget) > 0 ? budget : "",
    copy_language: languages[text("language")] ?? "",
    brand_voice: voices[text("voice")] ?? (line && OWN_VOICE + line),
    visual_treatment: styles[text("style")] ?? "",
  };
  const asked = stepFields.slice(0, last + 1).flat().map(({ field }) => field);
  return Object.fromEntries(asked.map((field) => [field, all[field] ?? ""]));
}

/** The saved profile as setup answers, so an unfinished setup opens where it was left. */
export function toSetupValues(fields: Fields): Values {
  const own = fields.brand_voice?.startsWith(OWN_VOICE) ? fields.brand_voice.slice(OWN_VOICE.length) : undefined;
  const values: Record<string, string | string[] | null | undefined> = {
    products: fields.fashion_category?.split(", "),
    description: fields.product_description,
    brand: fields.brand_name,
    audience: fields.target_audience,
    market: fields.primary_market,
    budget: fields.monthly_budget ? String(Number(fields.monthly_budget)) : null,
    language: nameOf(languages, fields.copy_language),
    voice: own === undefined ? nameOf(voices, fields.brand_voice) : "My own words",
    caption: own,
    style: nameOf(styles, fields.visual_treatment),
  };
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string | string[]] => Boolean(entry[1])));
}
