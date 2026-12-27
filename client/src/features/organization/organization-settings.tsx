"use client";

import { useOrganization } from "@clerk/nextjs";
import { MailPlus, Save, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { SubmitButton } from "@/components/app/submit-button";
import { SectionCard } from "@/components/app/surface";
import { FeedbackIcon, TeamIcon } from "@/components/icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { changeMemberRole } from "@/features/identity/actions";
import { RoleBadge } from "@/features/identity/role-badge";
import type { TeamMember } from "@/features/identity/team-panel";
import { BusinessProfile, type BusinessSettings } from "./business-profile";
import { roleName } from "./business-switcher";

const sections = [["general", "Business"], ["members", "Team"], ["invitations", "Invitations"]] as const;

const teamErrors: Record<string, string> = {
  forbidden: "Only an Owner can change member roles.",
  not_found: "That member is no longer in this business.",
  stale_revision: "This member changed since the page loaded. Review the list and try again.",
  last_owner: "A business needs at least one Owner. Make someone else Owner first.",
  provider_unavailable: "The role could not be changed right now. Try again.",
  api_unavailable: "The campaign API is unavailable. Try again.",
};

function initials(name: string) {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

/**
 * Business settings: AdAura's own screens over Clerk's organization API (name, logo, invitations,
 * leaving) and AdAura's member roles from /v1/members.
 */
export function OrganizationSettings({
  members,
  settings,
  canManage,
  error,
  saved,
}: {
  settings: BusinessSettings | null;
  members: TeamMember[];
  canManage: boolean;
  error?: string;
  saved: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "general";
  return (
    <Tabs value={tab} onValueChange={(next) => router.replace(`/organization?tab=${next}`, { scroll: false })} className="gap-6">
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
        <BusinessProfile settings={settings} canManage={canManage} owners={members.filter((m) => m.state === "active" && m.role === "owner").map((m) => m.display_name ?? m.email ?? "Owner")} />
      </TabsContent>
      <TabsContent value="members">
        <Members members={members} canManage={canManage} error={error} saved={saved} />
      </TabsContent>
      <TabsContent value="invitations">
        <Invitations canManage={canManage} />
      </TabsContent>
    </Tabs>
  );
}

function Members({ members, canManage, error, saved }: { members: TeamMember[]; canManage: boolean; error?: string; saved: boolean }) {
  const active = members.filter((m) => m.state === "active");
  const counts = { owner: 0, editor: 0, viewer: 0 };
  active.forEach((m) => (counts[m.role] += 1));
  return (
    <SectionCard
      icon={TeamIcon}
      tone="approval"
      title="Members"
      titleId="members-title"
      description={`${active.length} ${active.length === 1 ? "member" : "members"} · ${counts.owner} Owner, ${counts.editor} Editor, ${counts.viewer} Viewer`}
      flush
    >
      <div className="grid gap-4">
        {(error || saved) && (
          <div className="px-(--card-spacing)">
            {error ? (
              <FormMessage tone="error" role="alert">
                {teamErrors[error] ?? "The role could not be changed."}
              </FormMessage>
            ) : (
              <FormMessage tone="success" role="status">
                Role updated.
              </FormMessage>
            )}
          </div>
        )}
        <Table className="min-w-[40rem]">
          <caption className="sr-only">Members of this business</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Member</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Role</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {active.map((member) => {
              const name = member.display_name ?? member.email ?? "Team member";
              const fieldId = `org-role-${member.membership_id}`;
              return (
                <TableRow key={member.membership_id}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <Avatar className="size-10">
                        <AvatarFallback className="bg-sun text-xs font-extrabold text-foreground">{initials(name)}</AvatarFallback>
                      </Avatar>
                      <span className="grid min-w-0">
                        <span className="truncate font-bold">{name}</span>
                        {member.email && <span className="truncate text-xs text-muted-foreground">{member.email}</span>}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="success">Active</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {canManage ? (
                      <form action={changeMemberRole} className="inline-flex items-center gap-2">
                        <input type="hidden" name="membership_id" value={member.membership_id} />
                        <input type="hidden" name="expected_revision" value={member.revision} />
                        <input type="hidden" name="return_to" value="/organization" />
                        <label htmlFor={fieldId} className="sr-only">
                          Role for {name}
                        </label>
                        <NativeSelect id={fieldId} name="role" defaultValue={member.role} size="sm" className="w-32">
                          <NativeSelectOption value="owner">Owner</NativeSelectOption>
                          <NativeSelectOption value="editor">Editor</NativeSelectOption>
                          <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
                        </NativeSelect>
                        <SubmitButton variant="outline" size="sm" pendingText="Saving…">
                          <Save />
                          Save
                        </SubmitButton>
                      </form>
                    ) : (
                      <RoleBadge role={member.role} />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </SectionCard>
  );
}

function Invitations({ canManage }: { canManage: boolean }) {
  const { organization, invitations } = useOrganization({ invitations: { infinite: true, keepPreviousData: true } });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("org:editor");
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <SectionCard icon={FeedbackIcon} tone="sun" title="Invite a member" titleId="invite-title">
        {canManage ? (
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!organization) return;
              setBusy(true);
              setMessage(null);
              try {
                await organization.inviteMember({ emailAddress: email.trim(), role });
                setMessage({ tone: "success", text: `Invitation sent to ${email.trim()}.` });
                setEmail("");
                invitations?.revalidate?.();
              } catch {
                setMessage({ tone: "error", text: "The invitation could not be sent. Check the address, or whether they are already a member." });
              } finally {
                setBusy(false);
              }
            }}
          >
            <div aria-live="polite" className="empty:hidden">
              {message && (
                <FormMessage tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
                  {message.text}
                </FormMessage>
              )}
            </div>
            <FormField label="Email address" htmlFor="invite-email" required>
              <Input id="invite-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@brand.pk" required />
            </FormField>
            <FormField label="Role" htmlFor="invite-role" hint="Editors build and approve campaigns. Viewers see everything and change nothing.">
              <NativeSelect id="invite-role" value={role} onChange={(e) => setRole(e.target.value)}>
                <NativeSelectOption value="org:editor">Editor</NativeSelectOption>
                <NativeSelectOption value="org:viewer">Viewer</NativeSelectOption>
                <NativeSelectOption value="org:owner">Owner</NativeSelectOption>
              </NativeSelect>
            </FormField>
            <Button type="submit" loading={busy} loadingText="Sending…" disabled={!email.trim()}>
              <MailPlus />
              Send invitation
            </Button>
          </form>
        ) : (
          <FormMessage tone="info" role="note">
            Only an Owner can invite members.
          </FormMessage>
        )}
      </SectionCard>

      <SectionCard icon={TeamIcon} title="Pending invitations" titleId="pending-title" flush>
        {!invitations || invitations.isLoading ? (
          <div role="status" className="grid gap-3 px-(--card-spacing) pb-2">
            <span className="sr-only">Loading invitations…</span>
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : invitations.data?.length ? (
          <Table>
            <caption className="sr-only">Pending invitations</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Sent</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.data.map((inv) => (
                <TableRow key={inv.id}>
                  <TableCell className="font-bold">{inv.emailAddress}</TableCell>
                  <TableCell>{roleName(inv.role)}</TableCell>
                  <TableCell className="text-muted-foreground">{new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(inv.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={revoking === inv.id}
                        loadingText="Revoking…"
                        onClick={async () => {
                          setRevoking(inv.id);
                          try {
                            await inv.revoke();
                            invitations.revalidate?.();
                          } finally {
                            setRevoking(null);
                          }
                        }}
                      >
                        <Trash2 />
                        Revoke
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="mx-(--card-spacing) mb-1 rounded-2xl border-2 border-dashed border-input px-4 py-6 text-center text-sm text-muted-foreground">No pending invitations.</p>
        )}
      </SectionCard>
    </div>
  );
}
