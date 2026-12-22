import Link from "next/link";
import { WarningIcon } from "@/components/icons";
import { getAuthorizedApiClient } from "@/server/api";

/**
 * Shown on every workspace screen while billing makes the business read-only: a failed renewal
 * or a paused plan (FR-138, D24, D52). Reads still work; the Owner is sent to billing recovery.
 * Any failure to read the workspace shows nothing: each screen reports its own errors.
 */
export async function ReadOnlyBanner() {
  let workspace;
  try {
    workspace = (await (await getAuthorizedApiClient()).GET("/v1/workspace")).data;
  } catch {
    return null;
  }
  if (!workspace || workspace.usage.plan.write_mode !== "read_only") return null;
  const owner = workspace.role === "owner";
  return (
    <div role="alert" className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-danger/25 bg-danger-soft px-5 py-3 text-sm text-danger">
      <WarningIcon className="size-5 shrink-0" />
      <p className="min-w-[14rem] flex-1">
        <strong className="font-bold">This workspace is read-only.</strong> A billing problem stops generating, approving and publishing until it is fixed.
        {owner ? "" : " Ask the Owner to update billing."}
      </p>
      {owner && (
        <Link href="/billing" className="rounded-lg bg-danger px-3 py-1.5 text-xs font-bold text-white hover:opacity-90">
          Fix billing
        </Link>
      )}
    </div>
  );
}
