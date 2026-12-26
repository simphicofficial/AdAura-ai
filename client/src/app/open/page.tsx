import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { OpenBusiness } from "@/features/organization/open-business";

type SearchParams = Promise<{ business?: string | string[]; to?: string | string[] }>;

// Only the pages that emails link to, so this address cannot send anybody somewhere else.
const PAGES = /^\/(occasions|notifications)(\?[^#\\]*)?$/;

/**
 * Where links in emails lead: somebody with several businesses must land in the one the email is
 * about, not in the one they used last.
 */
export default async function OpenPage({ searchParams }: { searchParams: SearchParams }) {
  const { business, to } = await searchParams;
  const target = typeof to === "string" && PAGES.test(to) ? to : "/desk";
  if (!clerkConfigured()) redirect("/sign-in");
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) return redirectToSignIn();
  if (typeof business !== "string" || !/^org_\w+$/.test(business) || business === orgId) redirect(target);
  return <OpenBusiness business={business} to={target} />;
}
