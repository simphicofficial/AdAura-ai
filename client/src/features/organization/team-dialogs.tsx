"use client";

import { Check, Minus, Trash2, UserCog } from "lucide-react";
import { useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RoleBadge, type RoleName } from "@/features/identity/role-badge";
import { cn } from "@/lib/utils";
import type { ActionState } from "@/server/actions";
import { cancelInvitation, changeMemberRole, inviteMember, removeMember } from "./team-actions";
import { PersonIdentity, PersonStatus, type Person } from "./team-person";

const NOT_SAVED = "That change could not be saved. Try again in a moment.";

const withArticle: Record<RoleName, string> = { owner: "an Owner", editor: "an Editor", viewer: "a Viewer" };

const rank: Record<RoleName, number> = { viewer: 0, editor: 1, owner: 2 };
/** What each role may do, matching the API's role map. */
const rights: [string, RoleName][] = [
  ["View campaigns and results", "viewer"],
  ["Create ads and approve plans", "editor"],
  ["Publish and change budgets", "owner"],
  ["Manage team and billing", "owner"],
];

function useTeamChange() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(change: () => Promise<ActionState>, saved: () => void) {
    setPending(true);
    setError(null);
    try {
      const result = await change();
      if (result.status === "saved") saved();
      else setError(result.message ?? NOT_SAVED);
      return result;
    } catch {
      // The action could not be reached, for example offline.
      setError(NOT_SAVED);
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run, clear: () => setError(null) };
}

function RoleField({ id, value, onChange }: { id: string; value: RoleName; onChange: (role: RoleName) => void }) {
  return (
    <FormField label="Role" htmlFor={id} hint="Editors build and approve campaigns. Viewers see everything and change nothing.">
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value as RoleName)}>
        <NativeSelectOption value="editor">Editor</NativeSelectOption>
        <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
        <NativeSelectOption value="owner">Owner</NativeSelectOption>
      </NativeSelect>
    </FormField>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <FormMessage tone="error" role="alert">
      {error}
    </FormMessage>
  ) : null;
}

/** The "Invite member" button and its form, for an Owner. */
export function InviteMember({ canManage, onInvited }: { canManage: boolean; onInvited: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<RoleName>("editor");
  // One key per invitation, so a double click sends one. A refused key is spent.
  const [key, setKey] = useState(() => crypto.randomUUID() as string);
  const { pending, error, run, clear } = useTeamChange();

  // An open form stays when the role is lost, so the refusal is seen.
  if (!canManage && !open) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setEmail("");
          setRole("editor");
          clear();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <span aria-hidden="true">＋&nbsp;</span>
          Invite member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const address = email.trim();
            const result = await run(
              () => inviteMember(address, role, key),
              () => {
                setOpen(false);
                setKey(crypto.randomUUID());
                onInvited(`Invitation sent to ${address}.`);
              },
            );
            if (result?.nextKey) setKey(result.nextKey);
          }}
        >
          <DialogHeader>
            <DialogTitle>Invite a member</DialogTitle>
            <DialogDescription>They get an email with a link to join this business.</DialogDescription>
          </DialogHeader>
          <ErrorLine error={error} />
          <FormField label="Email address" htmlFor="invite-email" required>
            <Input id="invite-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@brand.pk" required />
          </FormField>
          <RoleField id="invite-role" value={role} onChange={setRole} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={pending} loadingText="Sending…">
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One person's details and, for an Owner, what can be changed. Each change is a step inside the
 * same dialog, so a refusal shows where the person is looking. Key it by the person.
 */
export function PersonDialog({
  person,
  canManage,
  onClose,
  onChanged,
  returnFocus,
}: {
  person: Person;
  canManage: boolean;
  onClose: () => void;
  onChanged: (message: string) => void;
  returnFocus: () => void;
}) {
  const [step, setStep] = useState<"details" | "role" | "remove">("details");
  const [role, setRole] = useState<RoleName>(person.role);
  const { pending, error, run, clear } = useTeamChange();
  const invited = person.kind === "invited";

  const back = () => {
    clear();
    setStep("details");
  };
  const done = (message: string) => () => {
    onClose();
    onChanged(message);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocus();
        }}
      >
        {step === "details" && (
          <>
            <DialogHeader>
              <DialogTitle>{invited ? "Invitation" : "Member details"}</DialogTitle>
              <DialogDescription>
                {person.kind === "invited"
                  ? `Invited on ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(person.invitedOn))}.`
                  : "What this person can do in your business."}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <PersonIdentity person={person} large />
              <RoleBadge role={person.role} />
            </div>
            <PersonStatus person={person} />
            <ul className="grid gap-3 border-t border-border pt-4">
              {rights.map(([label, needs]) => {
                const allowed = rank[person.role] >= rank[needs];
                return (
                  <li key={label} className="flex items-center gap-3 text-sm">
                    <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", allowed ? "bg-seashell text-rusty-spice" : "bg-bright-snow text-muted-foreground")}>
                      {allowed ? <Check className="size-3.5" aria-label="Allowed:" /> : <Minus className="size-3.5" aria-label="Not allowed:" />}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ul>
            {invited && <p className="text-sm text-muted-foreground">These apply after the invitation is accepted.</p>}
            {canManage ? (
              <DialogFooter>
                {!invited && (
                  <Button variant="outline" onClick={() => setStep("role")}>
                    <UserCog />
                    Change role
                  </Button>
                )}
                {!person.you && (
                  <Button variant="destructive" onClick={() => setStep("remove")}>
                    <Trash2 />
                    {invited ? "Cancel invitation" : "Remove member"}
                  </Button>
                )}
              </DialogFooter>
            ) : (
              <p className="text-sm text-muted-foreground">Only an Owner can change who is on the team.</p>
            )}
          </>
        )}

        {step === "role" && person.kind === "member" && (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (role === person.role) return back();
              void run(() => changeMemberRole(person.id, role, person.revision), done(`${person.name} is now ${withArticle[role]}.`));
            }}
          >
            <DialogHeader>
              <DialogTitle>Change role</DialogTitle>
              <DialogDescription>{person.email ?? person.name}</DialogDescription>
            </DialogHeader>
            <ErrorLine error={error} />
            <RoleField id="member-role" value={role} onChange={setRole} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={back}>
                Back
              </Button>
              <Button type="submit" loading={pending} loadingText="Saving…">
                Save role
              </Button>
            </DialogFooter>
          </form>
        )}

        {step === "remove" && (
          <>
            <DialogHeader>
              <DialogTitle>{invited ? "Cancel invitation?" : "Remove member?"}</DialogTitle>
              <DialogDescription>
                {invited ? `The invitation to ${person.email} will stop working.` : `${person.email ?? person.name} will lose access to this business.`}
              </DialogDescription>
            </DialogHeader>
            <ErrorLine error={error} />
            <DialogFooter>
              <Button variant="outline" onClick={back}>
                {invited ? "Keep invitation" : "Keep member"}
              </Button>
              <Button
                variant="destructive"
                loading={pending}
                loadingText={invited ? "Cancelling…" : "Removing…"}
                onClick={() =>
                  void (person.kind === "invited"
                    ? run(() => cancelInvitation(person.id), done("Invitation cancelled."))
                    : run(() => removeMember(person.id, person.revision), done(`${person.name} was removed.`)))
                }
              >
                {invited ? "Cancel invitation" : "Remove member"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
