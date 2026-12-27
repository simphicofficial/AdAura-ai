import { cache } from "react";
import { getAuthorizedApiClient } from "@/server/api";

/** The signed-in member's workspace, read once per request. Undefined when it cannot be read: each screen reports its own errors. */
export const getWorkspace = cache(async () => {
  try {
    return (await (await getAuthorizedApiClient()).GET("/v1/workspace")).data;
  } catch {
    return undefined;
  }
});
