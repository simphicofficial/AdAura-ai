"use client";

import { useRouter, useSearchParams } from "next/navigation";
import "./settings.css";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { FormMessage } from "@/components/app/page";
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
  emailChoices,
}: {
  businessId: string;
  userId: string;
  role: RoleName;
  settings: BusinessSettings | null;
  /** null when the list could not be read. */
  members: Member[] | null;
  invitations: Invitation[] | null;
  emailChoices: ReactNode;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const requested = params.get("tab") ?? "general";
  const tab = oldTabs[requested] ?? requested;
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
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
      className="workspace-settings biz-settings bs-d"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
        <div>
          <small>Workspace settings</small>
          <h1>
            {title} <em className="display-accent">{accent}</em>
          </h1>
        </div>
        {tab !== "team" && <div ref={setActions} />}
        {tab === "team" && <InviteMember key={businessId} canManage={canManage} onInvited={setMessage} />}
      </header>
      <div className="bs-nav">
        <TabsList variant="line" aria-label="Business settings sections" className="border-0">
          {sections.map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="bs-navlink flex-none">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {[["/accounts", "Ad accounts"], ["/billing", "Billing"]].map(([href, label]) => (
          <Link key={href} href={href} className="bs-navlink">
            {label}
          </Link>
        ))}
      </div>
      <TabsContent value="general">
        <BusinessProfile
          actions={actions}
          key={businessId + userId}
          settings={settings}
          canManage={canManage}
          emailChoices={emailChoices}
          teammates={(members ?? []).filter(m => m.state === "active" && m.role !== "owner").map(m => m.display_name ?? m.email ?? "Member")}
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
