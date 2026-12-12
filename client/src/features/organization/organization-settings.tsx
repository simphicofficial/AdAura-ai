"use client";

import { useOrganization } from "@clerk/nextjs";
import { Copy, ImageUp, LogOut, MailPlus, Save, Trash2, UserRoundX } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { SubmitButton } from "@/components/app/submit-button";
import { MiniStat, SectionCard } from "@/components/app/surface";
import { BusinessIcon, CheckIcon, FeedbackIcon, ShieldIcon, SignOutIcon, TeamIcon } from "@/components/icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { changeMemberRole } from "@/features/identity/actions";
import { RoleBadge } from "@/features/identity/role-badge";
import type { TeamMember } from "@/features/identity/team-panel";
import { BusinessMark, roleName } from "./business-switcher";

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
  canManage,
  error,
  saved,
}: {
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
      <TabsList aria-label="Business settings sections">
        <TabsTrigger value="general">
          <BusinessIcon /> General
        </TabsTrigger>
        <TabsTrigger value="members">
          <TeamIcon /> Members
        </TabsTrigger>
        <TabsTrigger value="invitations">
          <MailPlus /> Invitations
        </TabsTrigger>
      </TabsList>
      <TabsContent value="general">
        <General canManage={canManage} memberCount={members.filter((m) => m.state === "active").length} />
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

function General({ canManage, memberCount }: { canManage: boolean; memberCount: number }) {
  const { organization, membership, isLoaded } = useOrganization();
  const router = useRouter();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState<"name" | "logo" | "leave" | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!isLoaded || !organization) {
    return (
      <div role="status" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <span className="sr-only">Loading business details…</span>
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    );
  }
  const current = name ?? organization.name;
  const isOwner = membership?.role === "org:owner" || membership?.role === "org:admin";

  const run = async (kind: "name" | "logo", work: () => Promise<unknown>, ok: string) => {
    setBusy(kind);
    setMessage(null);
    try {
      await work();
      setMessage({ tone: "success", text: ok });
      router.refresh();
    } catch {
      setMessage({ tone: "error", text: "That change could not be saved. Try again in a moment." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-6">
        <SectionCard icon={BusinessIcon} tone="brief" title="Business profile" titleId="org-profile-title" description="How this business appears to your team and in the switcher.">
          <div className="grid gap-6">
            <div aria-live="polite" className="empty:hidden">
              {message && (
                <FormMessage tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
                  {message.text}
                </FormMessage>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-muted/60 p-4">
              <BusinessMark name={organization.name} imageUrl={organization.imageUrl} className="size-16 rounded-2xl text-2xl" />
              <div className="grid min-w-[12rem] flex-1 gap-1">
                <p className="font-bold">Logo</p>
                <p className="text-xs text-muted-foreground">Square PNG or JPG, at least 256 px. Shown in the switcher and on invitations.</p>
              </div>
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" loading={busy === "logo"} loadingText="Uploading…" onClick={() => fileRef.current?.click()}>
                    <ImageUp />
                    {organization.hasImage ? "Replace" : "Upload logo"}
                  </Button>
                  {organization.hasImage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => run("logo", () => organization.setLogo({ file: null }), "Logo removed.")}
                    >
                      <Trash2 />
                      Remove
                    </Button>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) run("logo", () => organization.setLogo({ file }), "Logo updated.");
                    }}
                  />
                </div>
              )}
            </div>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                run("name", () => organization.update({ name: current.trim() }), "Business name saved.");
              }}
            >
              <FormField label="Business name" htmlFor="org-name" required hint="Shown on the desk, in the switcher and in emails to your team.">
                <Input id="org-name" value={current} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required disabled={!canManage} autoComplete="organization" />
              </FormField>
              {canManage && (
                <div className="flex justify-end">
                  <Button type="submit" loading={busy === "name"} loadingText="Saving…" disabled={current.trim().length < 2 || current.trim() === organization.name}>
                    <Save />
                    Save name
                  </Button>
                </div>
              )}
            </form>
          </div>
        </SectionCard>

        <SectionCard icon={SignOutIcon} tone="approval" title="Leave this business" titleId="org-leave-title" description="You lose access to its campaigns, results and settings.">
          {isOwner ? (
            <FormMessage tone="info" role="note">
              Owners can’t leave while they are an Owner. Make another member Owner in Members, then change your own role.
            </FormMessage>
          ) : (
            <Button variant="outline" className="text-danger" onClick={() => setLeaving(true)}>
              <UserRoundX />
              Leave {organization.name}
            </Button>
          )}
        </SectionCard>
      </div>

      <aside className="grid gap-4 lg:sticky lg:top-24">
        <SectionCard icon={ShieldIcon} tone="sun" title="At a glance" titleId="org-glance-title">
          <div className="grid gap-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <MiniStat label="Members" value={memberCount} />
              <MiniStat label="Your role" value={roleName(membership?.role)} />
            </div>
            <MiniStat label="Created" value={new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(organization.createdAt)} />
            <div className="grid gap-1 rounded-xl border border-border bg-muted/70 px-3.5 py-3">
              <p className="text-xs font-semibold text-muted-foreground">Business ID</p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate font-mono text-xs font-bold">{organization.id}</code>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={copied ? "Copied" : "Copy business ID"}
                  onClick={async () => {
                    await navigator.clipboard.writeText(organization.id);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <CheckIcon className="size-4" /> : <Copy className="size-4" />}
                </Button>
              </div>
              <p className="text-[0.7rem] text-muted-foreground">Quote it when you contact support.</p>
            </div>
          </div>
        </SectionCard>
      </aside>

      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold">Leave {organization.name}?</DialogTitle>
            <DialogDescription>
              You will no longer see its campaigns or results. Approvals you made stay on record. An Owner can invite you again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setLeaving(false)}>
              Stay
            </Button>
            <Button
              variant="destructive"
              loading={busy === "leave"}
              loadingText="Leaving…"
              onClick={async () => {
                setBusy("leave");
                try {
                  await membership?.destroy();
                  router.push("/select-business");
                } catch {
                  setMessage({ tone: "error", text: "You could not leave this business right now." });
                  setLeaving(false);
                } finally {
                  setBusy(null);
                }
              }}
            >
              <LogOut />
              Leave business
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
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
      <SectionCard icon={FeedbackIcon} tone="sun" title="Invite a member" titleId="invite-title" description="They get an email with a link to join this business.">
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

      <SectionCard icon={TeamIcon} title="Pending invitations" titleId="pending-title" description="Invitations expire if they are not accepted." flush>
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
