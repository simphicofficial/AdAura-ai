"use client";

import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RoleBadge, roleLabel, type RoleName } from "@/features/identity/role-badge";
import { PersonDialog } from "./team-dialogs";
import { PersonIdentity, PersonStatus, type Person } from "./team-person";

const columns = "@2xl:grid-cols-[minmax(0,2.25fr)_1fr_1fr_1.1fr_2rem]";

function count(number: number, one: string) {
  return `${number} ${one}${number === 1 ? "" : "s"}`;
}

/** Everyone in the business and everyone still invited, with search, filters and details. */
export function TeamDirectory({
  people,
  viewerRole,
  message,
  onChanged,
  invitationsUnavailable,
}: {
  people: Person[];
  viewerRole: RoleName;
  message: string | null;
  onChanged: (message: string) => void;
  invitationsUnavailable?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const canManage = viewerRole === "owner";
  // The dialog is opened from state, so it is told which row to hand focus back to.
  const opener = useRef<HTMLButtonElement>(null);

  const needle = search.trim().toLowerCase();
  const shown = people.filter(
    (p) =>
      `${p.name} ${p.email ?? ""}`.toLowerCase().includes(needle) &&
      (role === "all" || p.role === role) &&
      (status === "all" || (status === "pending") === (p.kind === "invited")),
  );
  const joined = shown.filter((p) => p.kind === "member").length;
  // Read from the current list, so a refreshed page shows the current role and revision.
  const open = people.find((p) => p.id === openId);

  return (
    <div className="grid gap-4">
      {!canManage && (
        <FormMessage tone="info" role="note">
          You have {roleLabel[viewerRole]} access. An Owner manages who is on the team.
        </FormMessage>
      )}
      {invitationsUnavailable && (
        <FormMessage tone="error" role="alert">
          Pending invitations could not be loaded. Reload the page.
        </FormMessage>
      )}
      <div aria-live="polite" className="empty:hidden">
        {message && <FormMessage tone="success">{message}</FormMessage>}
      </div>

      <section aria-labelledby="team-title" className="@container rounded-[20px] border border-border bg-card px-4 pb-2 shadow-elevation sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-4 py-[22px]">
          <div className="grid gap-0.5">
            <h2 id="team-title" className="text-lg font-semibold tracking-[-0.02em]">
              Team members
            </h2>
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {count(joined, "member")}
              {canManage && ` · ${count(shown.length - joined, "pending invitation")}`}
            </p>
          </div>
          <div className="team-filters">
            <div className="relative min-w-0 flex-1 basis-56">
              <Input type="search" aria-label="Search name or email" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} className="px-3" />
            </div>
            <NativeSelect aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)} className="w-36">
              <NativeSelectOption value="all">All roles</NativeSelectOption>
              <NativeSelectOption value="owner">Owner</NativeSelectOption>
              <NativeSelectOption value="editor">Editor</NativeSelectOption>
              <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
            </NativeSelect>
            {canManage && (
              <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
                <NativeSelectOption value="all">All statuses</NativeSelectOption>
                <NativeSelectOption value="joined">Joined</NativeSelectOption>
                <NativeSelectOption value="pending">Pending</NativeSelectOption>
              </NativeSelect>
            )}
          </div>
        </div>

        {shown.length ? (
          <>
            <div aria-hidden="true" className={`hidden gap-4 rounded-xl bg-bright-snow px-3 py-3 text-[11px] font-semibold tracking-[0.065em] text-muted-foreground uppercase @2xl:grid ${columns}`}>
              <span>Member</span>
              <span>Role</span>
              <span>Status</span><span>Last active</span>
            </div>
            <ul aria-label="Team members">
              {shown.map((person) => (
                <li key={person.id} className="border-t border-border first:border-t-0">
                  <button
                    type="button"
                    aria-label={`View ${person.kind === "invited" ? person.email : person.name}`}
                    aria-haspopup="dialog"
                    aria-describedby={`${person.id}-about`}
                    onClick={(e) => {
                      opener.current = e.currentTarget;
                      setOpenId(person.id);
                    }}
                    className={`group grid w-full grid-cols-[minmax(0,1fr)_2rem] items-center gap-x-4 gap-y-2 rounded-xl px-3 py-4 text-left hover:bg-bright-snow focus-visible:outline-2 focus-visible:outline-rusty-spice ${columns}`}
                  >
                    <PersonIdentity person={person} />
                    <span id={`${person.id}-about`} className="col-start-1 row-start-2 flex flex-wrap items-center gap-2 pl-14 @2xl:contents">
                      <span>
                        <RoleBadge role={person.role} />
                      </span>
                      <PersonStatus person={person} />
                      <span className={person.kind==="invited" ? "hidden text-xs text-muted-foreground @2xl:block" : "w-full text-xs text-muted-foreground"}><span className="@2xl:hidden">Last active · </span>{person.kind === "invited" ? "Not joined" : person.you ? "Now" : "Unavailable"}</span>
                    </span>
                    <span aria-hidden="true" className="col-start-2 row-start-1 grid size-8 place-items-center rounded-full border border-border bg-card group-hover:border-seashell group-hover:bg-seashell group-hover:text-rusty-spice @2xl:col-start-5">
                      <ChevronRight className="size-4" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="grid justify-items-center gap-3 py-10">
            <p className="font-semibold">No matching members</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setRole("all");
                setStatus("all");
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
      </section>

      {open && <PersonDialog key={open.id} person={open} canManage={canManage} onClose={() => setOpenId(null)} onChanged={onChanged} returnFocus={() => opener.current?.focus()} />}
    </div>
  );
}
