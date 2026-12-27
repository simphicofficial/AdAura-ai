import { useOrganization } from "@clerk/nextjs";
import { useState } from "react";

/**
 * Runs `reset` while rendering when the signed-in business changes on a screen that stays open,
 * so nothing typed or reported for one business shows under another.
 */
export function useBusinessChange(reset: () => void) {
  const { organization } = useOrganization();
  const [shownFor, setShownFor] = useState(organization?.id);
  if (organization && organization.id !== shownFor) {
    setShownFor(organization.id);
    reset();
  }
}
