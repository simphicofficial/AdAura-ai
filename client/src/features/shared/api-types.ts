import type { components } from "@/server/api-schema";

/** Short names for the generated API schemas used by the P2 screens. */
type Schemas = components["schemas"];

export type CampaignSummary = Schemas["CampaignSummary"];
export type CampaignDetail = Schemas["CampaignDetail"];
export type PrefillOut = Schemas["PrefillOut"];
// The generator qualifies this name because the workspace router has a PlanOut too.
export type PlanOut = Schemas["adaura__api__routes__planning__PlanOut"];
export type PlanList = Schemas["PlanList"];
export type BriefOut = Schemas["BriefOut"];
export type PhaseBody = Schemas["PhaseBody"];
export type ApprovalOut = Schemas["ApprovalOut"];
export type OccurrenceOut = Schemas["OccurrenceOut"];
export type OccasionPage = Schemas["OccasionPage"];
export type BusinessSettingsOut = Schemas["BusinessSettingsOut"];
export type ReferencesResponse = Schemas["ReferencesResponse"];
export type ReferenceOut = Schemas["ReferenceOut"];
export type ModelOut = Schemas["ModelOut"];
export type FittingsOut = Schemas["FittingsOut"];
export type FittingItemOut = Schemas["FittingItemOut"];
export type QuoteOut = Schemas["QuoteOut"];
export type SetOut = Schemas["SetOut"];
export type SetDetailOut = Schemas["SetDetailOut"];
export type SetQuoteOut = Schemas["SetQuoteOut"];
export type ItemOut = Schemas["ItemOut"];
export type AdTextOut = Schemas["CopyOut"];
export type ReviewOut = Schemas["ReviewOut"];
export type ReviewEntryOut = Schemas["ReviewEntryOut"];
export type SelectionOut = Schemas["SelectionOut"];
