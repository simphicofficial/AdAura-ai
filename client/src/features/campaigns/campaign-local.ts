"use client";

import { useAuth } from "@clerk/nextjs";
import { createContext, useContext, useMemo } from "react";
import { remember, useLocalValue, useLocalValues } from "@/features/brand/brand-local";

/**
 * Parts of a campaign that the prototype has and the API does not store yet (docs/agent/CONFLICTS.md).
 * They stay in this browser, apart for every member, business and campaign, and are never sent as if saved.
 */
export type CampaignLocal = {
  /** The brief's audience and budget fields while they are not saved; its occasion and notes always. */
  brief?: Partial<Record<"audience" | "platform" | "occasion" | "starts_on" | "days" | "budget_kind" | "budget" | "notes", string>>;
  /** The plan version those fields were typed for; "0" before the first plan. */
  briefPlan?: string;
  image?: ImageLocal;
  content?: ContentLocal;
  schedule?: ScheduleLocal;
};

export type OverlaySpot = "None" | "Top left" | "Centre" | "Bottom left";
export type ImageLocal = {
  background?: string;
  describe?: string;
  /** The colours made from the description, and how often they were made. */
  made?: { hue: number; round: number };
  /** A small copy of the member's own background, for the preview. */
  picture?: string;
  overlay?: OverlaySpot;
  overlayText?: string;
};

export type ContentLocal = {
  mode?: "ai" | "own";
  intent?: string;
  difference?: string;
  competitor?: string;
  focus?: string;
  url?: string;
  savedForLater?: boolean;
  /** Texts not sent for review yet, and the set of ads they belong to. */
  set?: string;
  active?: number;
  /** What the member changed in each text; null where the stored text stands. */
  drafts?: (Copy | null)[];
  own?: Copy;
};
export type Copy = { style: string; headline: string; caption: string; description: string; hashtags: string; cta: string };

export type Post = { id: string; date: string; time: string; amount: number; now?: boolean; state: "Planned" | "Scheduled" | "Posted" | "Cancelled" };
export type ScheduleLocal = {
  start: string;
  end: string;
  /** Whole currency units. */
  total: number;
  /** Posts a week. */
  frequency: number;
  variant: number;
  /** Empty until a schedule is generated. */
  posts: Post[];
  status: "Draft" | "Scheduled" | "Paused" | "Ended";
  now?: boolean;
  /** Research notes for the launch checklist. */
  notes?: Record<string, string>;
};

const NONE: CampaignLocal = {};

function parse(raw: string | null): CampaignLocal {
  try {
    const value: unknown = JSON.parse(raw || "null");
    return value && typeof value === "object" ? (value as CampaignLocal) : NONE;
  } catch {
    return NONE;
  }
}

type Member = { userId: string | null | undefined; orgId: string | null | undefined };

/** Who the page was made for. It answers until Clerk has loaded, so that nothing typed before then is lost. */
export const CampaignMember = createContext<Member>({ userId: null, orgId: null });

function useScope() {
  const auth = useAuth();
  const page = useContext(CampaignMember);
  const { userId, orgId }: Member = auth.isLoaded ? auth : page;
  return userId && orgId ? `adaura-campaigns-v1:${userId}:${orgId}` : null;
}

/** One campaign's browser-only values, and a way to change some of them. */
export function useCampaignLocal(id: string) {
  const scope = useScope();
  const key = scope ? `${scope}:${id}` : "adaura-campaigns-v1:none";
  const raw = useLocalValue(key);
  const local = useMemo(() => parse(raw), [raw]);
  function change(patch: Partial<CampaignLocal> | null) {
    if (!scope) return false;
    // Read again: another field may have been written since this render.
    let now: CampaignLocal = NONE;
    try {
      now = parse(localStorage.getItem(key));
    } catch {}
    return remember(key, patch === null ? null : JSON.stringify({ ...now, ...patch }));
  }
  return { local, change };
}

/** The same values for every campaign of the list, by campaign. */
export function useCampaignLocals(ids: string[]): Record<string, CampaignLocal> {
  const scope = useScope();
  const raw = useLocalValues(scope, ids);
  return useMemo(() => {
    const parts = raw ? (JSON.parse(raw) as (string | null)[]) : [];
    return Object.fromEntries(ids.map((id, i) => [id, parse(parts[i] ?? null)]));
  }, [raw, ids]);
}
