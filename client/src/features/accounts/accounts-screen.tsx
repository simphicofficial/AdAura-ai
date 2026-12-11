"use client";

import Link from "next/link";
import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CheckIcon, ConnectionIcon, LockIcon, PlusIcon, ShieldIcon, TeamIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { adAccounts, billing } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";

type Account = Omit<(typeof adAccounts)[number], "status"> & { status: "connected" | "expired" | "disconnected" };

const roles = [
  {
    name: "Owner",
    text: "Everything an Editor can do, plus team, ad accounts and billing.",
    can: ["Approve plans, content, publishing and changes", "Connect and disconnect ad accounts", "Invite members and change roles", "Manage the plan and payment"],
  },
  {
    name: "Editor",
    text: "Builds and approves campaigns.",
    can: ["Edit the brand profile and briefs", "Generate and choose content", "Approve plans, content, publishing and changes"],
  },
  { name: "Viewer", text: "Sees everything, changes nothing.", can: ["View campaigns, content and results", "Read notifications"] },
];

/** Ad accounts and roles (UI contract 10; FR-008–014, FR-080–085). Preview only: Meta OAuth is not connected. */
export function AccountsScreen({ canManage, limitReached }: { canManage: boolean; limitReached?: boolean }) {
  const [accounts, setAccounts] = useState<Account[]>(adAccounts);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const connected = accounts.filter((a) => a.status === "connected").length;
  const limit = limitReached ? connected : billing.accounts.total;
  const expired = accounts.find((a) => a.status === "expired");

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      {expired && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-stage-approval px-5 py-4 text-sm text-stage-approval-ink">
          <WarningIcon className="size-5 shrink-0" />
          <p className="min-w-0 flex-1">
            <strong className="font-bold">{expired.name} needs reconnecting.</strong> Its Meta authorization expired, so it can&apos;t publish or
            change budgets. Live ads keep running.
          </p>
          {canManage && (
            <Button
              size="sm"
              onClick={() => {
                setAccounts(accounts.map((a) => (a.id === expired.id ? { ...a, status: "connected", checked: new Date().toISOString() } : a)));
                setNotice(`${expired.name} reconnected. Publishing is available again.`);
              }}
            >
              Reconnect with Meta
            </Button>
          )}
        </div>
      )}

      <div aria-live="polite" className="empty:hidden">
        {notice && <FormMessage tone="success">{notice}</FormMessage>}
      </div>

      <Card role="region" aria-labelledby="accounts-title">
        <CardHeader className="flex flex-wrap items-start gap-3">
          <IconTile icon={ConnectionIcon} tone="brief" />
          <div className="min-w-[14rem] flex-1">
            <SectionTitle id="accounts-title">Meta ad accounts</SectionTitle>
            <p className="text-sm text-muted-foreground">
              {connected} of {limit} connected on your {billing.plan.name} plan. Each account publishes to one Facebook Page, Feed only.
            </p>
          </div>
          {canManage &&
            (connected >= limit ? (
              <Button asChild variant="outline">
                <Link href="/billing">
                  <LockIcon />
                  Upgrade to connect more
                </Link>
              </Button>
            ) : (
              <Button onClick={() => setNotice("This opens Meta's sign-in to choose an ad account and Page. Not connected in this preview.")}>
                <PlusIcon />
                Connect an ad account
              </Button>
            ))}
        </CardHeader>
        <CardContent className="relative overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">Connected Meta ad accounts</caption>
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 font-bold">Account</th>
                <th className="py-2 font-bold">Connection</th>
                <th className="py-2 font-bold">Currency · time zone</th>
                <th className="py-2 font-bold">Facebook Page</th>
                <th className="py-2 text-right font-bold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t align-top">
                  <td className="py-3">
                    <p className="font-bold">{a.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{a.externalId}</p>
                  </td>
                  <td className="py-3">
                    <Badge variant={a.status === "connected" ? "success" : a.status === "expired" ? "danger" : "muted"}>
                      {a.status === "connected" ? "Connected" : a.status === "expired" ? "Expired" : "Disconnected"}
                    </Badge>
                    <p className="mt-1 text-xs text-muted-foreground">Checked {formatDay(a.checked)}</p>
                  </td>
                  <td className="py-3">
                    {a.currency} · {a.timezone}
                  </td>
                  <td className="py-3">{a.page}</td>
                  <td className="py-3 text-right">
                    {canManage && a.status !== "disconnected" && (
                      confirming === a.id ? (
                        <span className="inline-flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs">Live ads keep running; AdAura stops managing them.</span>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => {
                              setAccounts(accounts.map((x) => (x.id === a.id ? { ...x, status: "disconnected" } : x)));
                              setConfirming(null);
                              setNotice(`${a.name} disconnected.`);
                            }}
                          >
                            Disconnect
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => setConfirming(a.id)}>
                          Disconnect…
                        </Button>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldIcon className="size-4 shrink-0" />
            AdAura asks Meta only for ads management and Page access. Tokens are stored encrypted on the server and never shown in the browser.
          </p>
        </CardContent>
      </Card>

      <Card role="region" aria-labelledby="roles-title">
        <CardHeader className="flex flex-wrap items-start gap-3">
          <IconTile icon={TeamIcon} tone="approval" />
          <div className="min-w-[14rem] flex-1">
            <SectionTitle id="roles-title">Roles</SectionTitle>
            <p className="text-sm text-muted-foreground">Every member has one role in this business. Approvals are recorded with the member&apos;s name and role.</p>
          </div>
          <Button asChild variant="outline">
            <Link href="/desk">Manage team members</Link>
          </Button>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-4 md:grid-cols-3">
            {roles.map((role) => (
              <li key={role.name} className="grid content-start gap-2 rounded-2xl bg-muted/50 p-4">
                <p className="text-lg font-extrabold">{role.name}</p>
                <p className="text-sm text-muted-foreground">{role.text}</p>
                <ul className="grid gap-1.5 text-sm">
                  {role.can.map((c) => (
                    <li key={c} className="flex items-start gap-2">
                      <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.2} />
                      {c}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
