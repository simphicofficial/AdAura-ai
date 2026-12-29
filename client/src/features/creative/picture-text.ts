import type { ImageLocal } from "@/features/campaigns/campaign-local";
import type { ItemOut } from "@/features/shared/api-types";
import type { Spot } from "./studio-canvas";

const places = { "Top left": "top_left", Centre: "centre", "Bottom left": "bottom_left" } as const;
type Place = Exclude<Spot, "None">;

/** The member's own words on a picture (FR-050), or null for a picture without them. */
export type PictureText = { spot: Place; text: string } | null;

export const placeCode = (spot: Place) => places[spot];

/** The words that are part of the stored picture. */
export function storedText(picture: ItemOut | undefined): PictureText {
  const message = picture?.version?.overlays.find((overlay) => overlay.kind === "message");
  const spot = (Object.keys(places) as Place[]).find((each) => places[each] === message?.spot);
  return message && spot ? { spot, text: message.text } : null;
}

/** What the screen shows: the member's changes in this browser on top of the stored words. */
export function shownText(stored: PictureText, image: ImageLocal): { spot: Spot; text: string } {
  return { spot: image.overlay ?? stored?.spot ?? "None", text: image.overlayText ?? stored?.text ?? "" };
}

/** What the picture should carry, or undefined when it does already. Nothing is added unless a place and words are chosen. */
export function textChange(stored: PictureText, { spot, text }: { spot: Spot; text: string }): PictureText | undefined {
  const words = text.trim().replace(/\s+/g, " ");
  const wanted = spot === "None" || !words ? null : { spot, text: words };
  return wanted?.spot === stored?.spot && wanted?.text === stored?.text ? undefined : wanted;
}
