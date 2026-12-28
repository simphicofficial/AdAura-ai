"use client";

import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { FormMessage, PageTitle } from "@/components/app/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RoleName } from "@/features/identity/role-badge";
import { BusinessProfile, type BusinessSettings } from "./business-profile";
import { InviteMember } from "./team-dialogs";
import { TeamDirectory } from "./team-directory";
import { teamOf, type Invitation, type Member } from "./team-person";
import { useBusinessChange } from "./use-business-change";

const sections = [["general", "Business"], ["team", "Team"]] as const;
/** The Team tab used to be two tabs; old links still open it. */
const oldTabs: Record<string, string> = { members: "team", invitations: "team" };

/**
 * Business settings: the business profile (Clerk's organization and AdAura's regional settings) and
 * the team, whose members and invitations come from the AdAura API.
 */
export function OrganizationSettings({
  businessId,
  userId,
  role,
  settings,
  members,
  invitations,
}: {
  businessId: string;
  userId: string;
  role: RoleName;
  settings: BusinessSettings | null;
  /** null when the list could not be read. */
  members: Member[] | null;
  invitations: Invitation[] | null;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const requested = params.get("tab") ?? "general";
  const tab = oldTabs[requested] ?? requested;
  const canManage = role === "owner";
  const [message, setMessage] = useState<string | null>(null);
  useBusinessChange(() => setMessage(null));
  const [title, accent] = tab === "team" ? ["Team", "management."] : ["Business", "settings."];
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        setMessage(null);
        router.replace(`/organization?tab=${next}`, { scroll: false });
      }}
      className="gap-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
        <div className="grid gap-1.5">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">Workspace settings</p>
          <PageTitle>
            {title} <em className="display-accent">{accent}</em>
          </PageTitle>
        </div>
        {tab === "team" && <InviteMember key={businessId} canManage={canManage} onInvited={setMessage} />}
      </header>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border">
        <TabsList variant="line" aria-label="Business settings sections" className="border-0">
          {sections.map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="flex-none">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {[["/accounts", "Ad accounts"], ["/billing", "Billing"]].map(([href, label]) => (
          <Link key={href} href={href} className="px-1 text-sm leading-10 font-medium text-muted-foreground hover:text-rusty-spice">
            {label}
          </Link>
        ))}
      </div>
      <TabsContent value="general">
        <BusinessProfile
          settings={settings}
          canManage={canManage}
          owners={(members ?? []).filter((m) => m.state === "active" && m.role === "owner").map((m) => m.display_name ?? m.email ?? "Owner")}
        />
      </TabsContent>
      <TabsContent value="team">
        {members ? (
          <TeamDirectory
            key={businessId}
            people={teamOf(members, invitations ?? [], userId)}
            viewerRole={role}
            message={message}
            onChanged={setMessage}
            invitationsUnavailable={canManage && invitations === null}
          />
        ) : (
          <FormMessage tone="error" role="alert">
            The team could not be loaded. Reload the page.
          </FormMessage>
        )}
      </TabsContent>
    </Tabs>
  );
}
