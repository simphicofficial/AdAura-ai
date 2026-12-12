"use client";

import Link from "next/link";
import { StageChip, type StageFamily } from "@/components/app/sunny";
import { ArrowIcon, EditIcon, PlusIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { chipClass, quietClass } from "@/components/ds/table";
import { cn } from "@/lib/utils";

/** The row's "more" menu: quiet until the row is hovered or focused (design system "DataTable"). */
export function RowMenu({ name, detailsHref, openHref, next }: { name: string; detailsHref: string; openHref: string; next: { label: string; href: string | null } }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${name}`}
        className={cn("grid size-[30px] place-items-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground data-[state=open]:bg-surface-muted data-[state=open]:text-foreground", quietClass)}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="19" cy="12" r="1.7" />
        </svg>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[208px]">
        <DropdownMenuLabel className="truncate">{name}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href={detailsHref} scroll={false}>
            <EditIcon className="text-muted-foreground" />
            Show details
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={openHref}>
            <ArrowIcon className="text-muted-foreground" />
            Open campaign
          </Link>
        </DropdownMenuItem>
        {next.href && next.href !== openHref && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="font-extrabold text-violet-ink">
              <Link href={next.href}>
                <ArrowIcon className="size-4" />
                {next.label}
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "+ Stage": a dashed chip that opens the stage choices with their counts. */
export function StageFilterMenu({ options }: { options: { family: StageFamily; count: number; href: string }[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={chipClass}>
        <PlusIcon className="size-3.5" />
        Stage
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[250px]">
        <DropdownMenuLabel>Stage</DropdownMenuLabel>
        {options.map((o) => (
          <DropdownMenuItem key={o.family} asChild className="justify-between">
            <Link href={o.href} scroll={false}>
              <StageChip family={o.family} />
              <span className="text-xs text-muted-foreground tabular-nums">{o.count}</span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
