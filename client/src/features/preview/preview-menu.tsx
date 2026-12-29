"use client";

import { ChevronDown, Eye } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const pill = "inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-foreground/25 bg-card px-3 text-xs font-bold";

/** The Preview pill; with designed states it opens a menu to switch between them. */
export function PreviewMenu({ states, current, note = "sample data" }: { states?: { id: string; label: string; href: string }[]; current?: string; note?: string }) {
  const label = (
    <>
      <Eye className="size-3.5" aria-hidden="true" />
      Preview
      <span className="font-semibold text-muted-foreground">· {note}</span>
    </>
  );
  if (!states?.length) {
    return (
      <span className={pill} title="Not connected to Meta yet: nothing here is sent, spent or charged.">
        {label}
      </span>
    );
  }
  const active = states.find((s) => s.id === current) ?? states[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(pill, "hover:bg-sun-soft focus-visible:ring-3 focus-visible:ring-violet/30 focus-visible:outline-none")} aria-label={`Preview states, showing ${active.label}`}>
        {label}
        <span className="text-foreground">· {active.label}</span>
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 rounded-2xl p-1.5 shadow-pop">
        <DropdownMenuLabel className="px-2.5 text-xs font-normal text-muted-foreground">Sample data. Nothing is saved or charged.</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <nav aria-label="Preview states">
          {states.map((state) => (
            <DropdownMenuItem key={state.id} asChild className="rounded-xl px-2.5 py-2 font-semibold">
              <Link href={state.href} aria-current={state.id === current ? "page" : undefined} className={cn(state.id === current && "bg-sun-soft")}>
                {state.label}
              </Link>
            </DropdownMenuItem>
          ))}
        </nav>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
