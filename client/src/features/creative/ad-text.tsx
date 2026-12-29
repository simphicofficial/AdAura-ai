"use client";

import { WandSparkles } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { EditIcon, HistoryIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { AdTextOut, ItemOut, QuoteOut } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";
import { editText, makeAgain } from "./ad-actions";
import { capital, ctaLabels, ctasFor, itemName, script, tones } from "./ad-words";
import { HistorySheet } from "./history-sheet";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { useCommand } from "./use-command";

type Props = {
  campaignId: string;
  setId: string;
  objective: string;
  item: ItemOut;
  /** What a rewrite costs. */
  quote: QuoteOut | null;
  canEdit: boolean;
  /** Said before a change when this text is part of an approved ad. */
  approvalNote: string | null;
  notes: ReactNode;
};

/** One text of the ad (FR-054 to FR-058, FR-062): read it, edit it by hand for free, or have it rewritten. Pictures stay as they are. */
export function AdText({ campaignId, setId, objective, item, quote, canEdit, approvalNote, notes }: Props) {
  const [editing, setEditing] = useState(false);
  const { version } = item;
  const copy = version?.copy_text;
  if (!version || !copy)
    return item.status === "pending" ? <p className="text-sm text-muted-foreground">The text is being written.</p> : <FormMessage tone="error">{item.failure_message ?? "This text was not made."}</FormMessage>;
  const at = { campaignId, setId, itemId: item.id, version: version.number };
  return (
    <div className="grid gap-6">
      <div className="grid min-w-0 content-start gap-4">
        {editing ? (
          <EditForm {...{ at, objective, copy, approvalNote }} close={() => setEditing(false)} />
        ) : (
          <>
            <Words copy={copy} />
            <RewriteStatus item={item} />
            <div className="flex flex-wrap gap-2">
              {canEdit && (
                <>
                  <Button variant="outline" onClick={() => setEditing(true)}>
                    <EditIcon />
                    Edit text
                  </Button>
                  <Rewrite {...{ at, item, quote, approvalNote }} tone={copy.tone} />
                </>
              )}
              <HistorySheet
                {...{ campaignId, setId, item, canEdit, approvalNote }}
                trigger={
                  <Button variant="outline" size="icon" aria-label={`History of ${itemName(item)}`}>
                    <HistoryIcon />
                  </Button>
                }
              />
            </div>
          </>
        )}
      </div>
      {notes}
    </div>
  );
}

/** Where the latest rewrite of a text stands, while it runs and when it failed. */
export function RewriteStatus({ item }: { item: ItemOut }) {
  if (item.operation?.status === "running")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-3.5" aria-hidden="true" />
        Making the new version. This one stays until it is ready.
      </p>
    );
  if (item.operation?.status === "failed") return <FormMessage tone="error">{item.operation.failure_message ?? "The change was not made."} This version stays, and nothing was charged.</FormMessage>;
  return null;
}

function Words({ copy }: { copy: AdTextOut }) {
  return (
    <div className="grid gap-2 rounded-2xl border p-4" {...script(copy.language)}>
      <p className="text-[17px] font-semibold">{copy.headline}</p>
      <p className="text-sm whitespace-pre-line">{copy.primary_text}</p>
      <p className="text-sm text-muted-foreground">{copy.description}</p>
      {copy.hashtags.length > 0 && <p className="text-sm text-rusty-spice">{copy.hashtags.join(" ")}</p>}
      <p className="text-[13px] text-muted-foreground" dir="ltr" lang="en">
        Button: {ctaLabels[copy.cta] ?? copy.cta}
      </p>
    </div>
  );
}

/** What Facebook Feed shows without cutting it off (format_rules.py). The API checks every rule again. */
const limits = { headline: 40, primary_text: 125, description: 30 };

const problems: Record<string, string> = {
  empty: "Write something here.",
  too_long: "This is longer than Facebook Feed shows.",
  link: "Links are not allowed here.",
  hidden_characters: "Remove the hidden characters. Typing the text again helps.",
  emoji_run: "Use at most three emoji in a row.",
  whitespace: "Remove the extra spaces or line breaks.",
  too_many: "Use up to 5 hashtags.",
  invalid: "Start each hashtag with # and use one word of up to 30 characters.",
  duplicate: "Use each hashtag once.",
  not_allowed: "Choose another button for this campaign.",
};

function EditForm({ at, objective, copy, approvalNote, close }: { at: Parameters<typeof editText>[1]; objective: string; copy: AdTextOut; approvalNote: string | null; close: () => void }) {
  const { run, running, error } = useCommand();
  const [first] = useState(copy);
  const [draft, setDraft] = useState({ headline: copy.headline, primary_text: copy.primary_text, description: copy.description, hashtags: copy.hashtags.join(" "), cta: copy.cta });
  const set = (name: keyof typeof draft) => (event: { target: { value: string } }) => setDraft({ ...draft, [name]: event.target.value });
  const problem = (field: string) => {
    const found = error?.findings.find((finding) => finding.field === field)?.problem;
    return found && (problems[found] ?? "Check this field.");
  };
  const wrongScript = error?.findings.some((finding) => finding.problem === "wrong_script");
  const written = script(copy.language);
  // A teammate saved a newer version while this form was open.
  const newer = JSON.stringify(first) !== JSON.stringify(copy);

  const field = (name: keyof typeof limits, label: string, long = false) => {
    const count = [...draft[name].trim()].length;
    const props = { id: `${at.itemId}-${name}`, value: draft[name], onChange: set(name), "aria-invalid": problem(name) ? true : undefined, "aria-describedby": `${at.itemId}-${name}-count`, ...written };
    return (
      <FormField
        label={label}
        htmlFor={props.id}
        error={problem(name)}
        hintId={props["aria-describedby"]}
        hint={
          <span className={cn(count > limits[name] && "font-semibold text-danger")}>
            {count} of {limits[name]} characters
          </span>
        }
      >
        {long ? <Textarea {...props} rows={3} /> : <Input {...props} />}
      </FormField>
    );
  };

  return (
    <form
      className="grid gap-4 rounded-2xl border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const text = { headline: draft.headline.trim(), primary_text: draft.primary_text.trim(), description: draft.description.trim(), hashtags: draft.hashtags.split(/\s+/).filter(Boolean), cta: draft.cta };
        run("edit", { text, over: at.version }, (key) => editText(key, at, text), close);
      }}
    >
      {newer && (
        <div className="grid gap-2">
          <p className="text-sm font-medium">The text now in use. Saving replaces it with yours:</p>
          <Words copy={copy} />
        </div>
      )}
      {field("headline", "Headline")}
      {field("primary_text", "Main text", true)}
      {field("description", "Description")}
      <FormField label="Hashtags" htmlFor={`${at.itemId}-hashtags`} optional error={problem("hashtags")} hint="Up to 5, with a space between them.">
        <Input id={`${at.itemId}-hashtags`} value={draft.hashtags} onChange={set("hashtags")} dir="auto" />
      </FormField>
      <FormField label="Button" htmlFor={`${at.itemId}-cta`} error={problem("cta")}>
        <NativeSelect id={`${at.itemId}-cta`} value={draft.cta} onChange={set("cta")}>
          {[...new Set([copy.cta, ...(ctasFor[objective] ?? [])])].map((cta) => (
            <NativeSelectOption key={cta} value={cta}>
              {ctaLabels[cta] ?? cta}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormField>
      {approvalNote && <p className="rounded-xl bg-seashell p-3.5 text-sm">{approvalNote}</p>}
      <div aria-live="polite" className="empty:hidden">
        {error && (
          <StepFailure
            error={{
              ...error,
              text:
                error.code === "nothing_to_change"
                  ? "Nothing is different yet. Change the text, or cancel."
                  : wrongScript
                    ? copy.language === "urdu"
                      ? "Write this text in Urdu script. Its language cannot be changed here."
                      : "Write this text in Latin letters. Its language cannot be changed here."
                    : error.code === "invalid_edit"
                      ? "Correct the marked fields, then save again."
                      : error.text,
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={running !== null} loadingText="Saving…">
          Save text
        </Button>
        <Button type="button" variant="outline" onClick={close} disabled={running !== null}>
          Cancel
        </Button>
        <span className="text-[13px] text-muted-foreground">Free. AdAura reviews it again.</span>
      </div>
    </form>
  );
}

function Rewrite({ at, item, quote, tone, approvalNote }: { at: Parameters<typeof editText>[1]; item: ItemOut; quote: QuoteOut | null; tone: string; approvalNote: string | null }) {
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState(tone);
  const { run, running, error, clear } = useCommand();
  return (
    <Dialog open={open} onOpenChange={(next) => (clear(), setOpen(next))}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <WandSparkles />
          {quote ? `Rewrite for ${credits(quote.credits)}` : "Rewrite"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rewrite {itemName(item).toLowerCase()}</DialogTitle>
          <DialogDescription>AdAura writes a new text in the same language. Your pictures stay as they are.</DialogDescription>
        </DialogHeader>
        <FormField label="Tone" htmlFor={`${item.id}-tone`}>
          <NativeSelect id={`${item.id}-tone`} value={wanted} onChange={(event) => setWanted(event.target.value)}>
            {[...new Set([...tones, tone])].map((each) => (
              <NativeSelectOption key={each} value={each}>
                {capital(each)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
        {approvalNote && <p className="rounded-xl bg-seashell p-3.5 text-sm">{approvalNote}</p>}
        <div aria-live="polite" className="empty:hidden">
          {error && <StepFailure error={error} />}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            disabled={!quote?.affordable}
            loading={running !== null}
            loadingText="Starting…"
            onClick={() => quote && run("rewrite", { tone: wanted, over: at.version }, (key) => makeAgain(key, at, quote.rate_version, { tone: (tones as readonly string[]).includes(wanted) ? wanted : undefined }), () => setOpen(false))}
          >
            {quote ? `Rewrite for ${credits(quote.credits)}` : "Rewrite"}
          </Button>
        </DialogFooter>
        <p className="text-[13px] text-muted-foreground">{quote?.affordable ? "Charged only when the new text is ready." : <PriceNote quote={quote} />}</p>
      </DialogContent>
    </Dialog>
  );
}
