import { SettingsLinks } from "@/features/organization/settings-links";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { AccountsScreen } from "@/features/accounts/accounts-screen";
import { PreviewNotice } from "@/features/preview/preview-notice";

export const metadata: Metadata = { title: "Accounts & team" };

type SearchParams = Promise<{ state?: string }>;

const states = [
  { id: "owner", label: "As an Owner" },
  { id: "limit", label: "Account limit reached" },
  { id: "viewer", label: "As a Viewer" },
] as const;

export default async function AccountsPage({ searchParams }: { searchParams: SearchParams }) {
  const { state } = await searchParams;
  const current = states.find((s) => s.id === state)?.id ?? "owner";
  return (
    <>
      <PageHeader eyebrow="Workspace settings" className="mb-2"
        title={<>Accounts <em>&amp; team</em></>}
        actions={<PreviewNotice className="mb-0" current={current} states={states.map((s) => ({ ...s, href: s.id === "owner" ? "/accounts" : `/accounts?state=${s.id}` }))} />}
      />
      <SettingsLinks active="/accounts" />
      <AccountsScreen key={current} canManage={current !== "viewer"} limitReached={current === "limit"} />
    </>
  );
}
