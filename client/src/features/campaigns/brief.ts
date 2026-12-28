/** The values of the campaign brief and the choices it offers (FR-024, FR-025). */

export const briefFields = ["name", "objective", "product_name", "product_description", "presentation_mode", "occasion", "starts_on", "budget_kind", "budget", "currency", "notes"] as const;

export type BriefField = (typeof briefFields)[number];
export type Brief = Record<BriefField, string>;

/** In the prototype's order, with one plain reason each. */
export const goals = [
  { value: "sales", label: "Sales", description: "Get more orders" },
  { value: "traffic", label: "Traffic", description: "Bring people to your store" },
  { value: "engagement", label: "Engagement", description: "Start conversations" },
  { value: "awareness", label: "Awareness", description: "Reach new shoppers" },
];

/** The API has these two; Lifestyle is a picture style of the brand, not of one campaign. */
export const photoStyles = [
  { value: "on_model", label: "On a model", description: "Show the fit and scale", suffix: "" },
  { value: "product_only", label: "Product only", description: "Focus on product details", suffix: "-flat" },
];
