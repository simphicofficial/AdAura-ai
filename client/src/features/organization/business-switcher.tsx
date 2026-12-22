"use client";

import { useOrganization, useOrganizationList } from "@clerk/nextjs";
import { Check, ChevronsUpDown, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { CreateBusinessDialog } from "./create-business-dialog";

const roleNames: Record<string, string> = { "org:owner": "Owner", "org:editor": "Editor", "org:viewer": "Viewer", "org:admin": "Owner", "org:member": "Member" };
export const roleName = (key?: string | null) => (key ? roleNames[key] ?? key.replace(/^org:/, "") : "");

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
}

export function BusinessMark({ name, imageUrl, className }: { name: string; imageUrl?: string | null; className?: string }) {
  return imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={imageUrl} alt="" className={cn("size-8 shrink-0 rounded-lg border border-border object-cover", className)} />
  ) : (
    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-sun text-sm font-extrabold text-foreground", className)} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** The top-bar business switcher: AdAura's own menu over Clerk's organization data. */
export function BusinessSwitcher() {
  const router = useRouter();
  const { organization, membership, isLoaded } = useOrganization();
  const { userMemberships, setActive, isLoaded: listLoaded } = useOrganizationList({ userMemberships: { infinite: true } });
  const [switching, setSwitching] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (!isLoaded) {
    return <span className="h-[38px] w-44 animate-pulse rounded-lg bg-card" aria-hidden="true" />;
  }

  const name = organization?.name ?? "Choose a business";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-[38px] max-w-[15rem] gap-[9px] pr-2.5 pl-1.5" aria-label="Open organization switcher">
            {/* Design system switcher: an ink mark with sun initials, then the business name on one line. */}
            <BusinessMark name={name} imageUrl={organization?.imageUrl} className="size-[26px] rounded-sm bg-foreground text-[11px] text-sun" />
            <span className="hidden min-w-0 truncate text-[13.5px] font-bold md:block">{name}</span>
            <span className="sr-only">{roleName(membership?.role)}</span>
            {switching ? <Spinner className="text-muted-foreground" /> : <ChevronsUpDown className="text-muted-foreground" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="px-2.5 text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">Your businesses</DropdownMenuLabel>
          <DropdownMenuGroup className="max-h-72 overflow-y-auto">
            {!listLoaded && (
              <DropdownMenuItem disabled className="gap-2">
                <Spinner /> Loading businesses…
              </DropdownMenuItem>
            )}
            {userMemberships.data?.map((m) => {
              const active = m.organization.id === organization?.id;
              return (
                <DropdownMenuItem
                  key={m.id}
                  className="gap-3 rounded-xl px-2.5 py-2"
                  onSelect={async () => {
                    if (active || !setActive) return;
                    setSwitching(m.organization.id);
                    await setActive({ organization: m.organization.id });
                    setSwitching(null);
                    router.push("/desk");
                    router.refresh();
                  }}
                >
                  <BusinessMark name={m.organization.name} imageUrl={m.organization.imageUrl} />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-bold">{m.organization.name}</span>
                    <span className="text-xs text-muted-foreground">{roleName(m.role)}</span>
                  </span>
                  {active && <Check className="size-4" aria-label="Current business" />}
                </DropdownMenuItem>
              );
            })}
            {userMemberships.hasNextPage && (
              <DropdownMenuItem onSelect={(e) => { e.preventDefault(); userMemberships.fetchNext?.(); }} className="justify-center text-xs font-bold">
                Show more
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild className="gap-3 rounded-xl px-2.5 py-2 font-semibold">
            <Link href="/organization">
              <Settings className="size-4" />
              Business settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem className="gap-3 rounded-xl px-2.5 py-2 font-semibold" onSelect={() => setCreating(true)}>
            <Plus className="size-4" />
            Create a business
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateBusinessDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

