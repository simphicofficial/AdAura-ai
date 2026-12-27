"use client";

import { useOrganizationList } from "@clerk/nextjs";
import { Building2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { whileOnline } from "./while-online";

/** Create a business (a Clerk organization) and switch to it. */
export function CreateBusinessDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { createOrganization, setActive } = useOrganizationList();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!createOrganization || !setActive || name.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const org = await whileOnline(() => createOrganization({ name: name.trim() }));
      await setActive({ organization: org.id });
      onOpenChange(false);
      setName("");
      router.push("/onboarding");
      router.refresh();
    } catch {
      setError("The business could not be created. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <span className="mb-1 grid size-11 place-items-center rounded-xl bg-sun" aria-hidden="true">
              <Building2 className="size-5" />
            </span>
            <DialogTitle className="text-xl font-extrabold">Create a business</DialogTitle>
            <DialogDescription>Each business has its own brand profile, campaigns, ad accounts, team and plan. You become its Owner.</DialogDescription>
          </DialogHeader>
          {error && (
            <FormMessage tone="error" role="alert">
              {error}
            </FormMessage>
          )}
          <FormField label="Business name" htmlFor="new-business-name" required hint="You can change it later in Business settings.">
            <Input id="new-business-name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required autoComplete="organization" autoFocus />
          </FormField>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} loadingText="Creating…" disabled={name.trim().length < 2}>
              <Building2 />
              Create business
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
