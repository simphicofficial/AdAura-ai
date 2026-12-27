"use client";

import Link from "next/link";
import { ArrowIcon, EditIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** A campaign row's "more" menu. */
export function RowMenu({ id, name, detailsHref, openHref, next }: { id: string; name: string; detailsHref: string; openHref: string; next: { label: string; href: string | null } }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${name}`}
        data-campaign-menu={id}
        className="grid size-8.5 shrink-0 place-items-center rounded-full border border-border hover:bg-seashell data-[state=open]:bg-seashell"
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
