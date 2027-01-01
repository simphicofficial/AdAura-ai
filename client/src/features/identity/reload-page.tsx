"use client";

import { useEffect } from "react";
import { LoadingRegion } from "@/components/app/skeletons";

/** Loads the current page again in full, which also lets go of every kept page. */
export function ReloadPage() {
  useEffect(() => window.location.reload(), []);
  return <LoadingRegion label="Checking your sign-in…">{null}</LoadingRegion>;
}
