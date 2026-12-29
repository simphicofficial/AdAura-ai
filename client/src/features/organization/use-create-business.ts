import { useOrganizationList } from "@clerk/nextjs";
import { useEffect, useRef } from "react";
import { whileOnline } from "./while-online";

/** How long a press waits for Clerk, which loads after the page on a slow connection. */
const LOADING_LIMIT_MS = 20_000;

/**
 * Creates a business (a Clerk organization) and makes it the open one. When the connection is lost after
 * the business was made, trying again opens that business instead of making a second one.
 */
export function useCreateBusiness() {
  const list = useOrganizationList();
  const latest = useRef(list);
  useEffect(() => {
    latest.current = list;
  });
  const unopened = useRef<{ id: string; name: string }>(null);

  async function loaded() {
    for (const end = Date.now() + LOADING_LIMIT_MS; Date.now() < end; ) {
      if (latest.current.isLoaded) return latest.current;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Clerk did not load");
  }

  /** `onMade` runs before the switch, which renders the page again for the new business. */
  return async (name: string, onMade?: (id: string) => void): Promise<string> => {
    const { createOrganization, setActive } = await loaded();
    if (unopened.current?.name !== name) {
      await whileOnline(async () => {
        const { id } = await createOrganization({ name });
        unopened.current = { id, name };
      });
    }
    const { id } = unopened.current!;
    onMade?.(id);
    await whileOnline(() => setActive({ organization: id }));
    unopened.current = null;
    return id;
  };
}
