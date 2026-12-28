"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CheckIcon, EditIcon, SparkleIcon, VisualsIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { CostTag, ScoreChip } from "@/features/preview/preview-notice";
import { copyVariants, rates, sampleImages, treatments, visualHistory, visuals as sampleVisuals, type Treatment, type Visual } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { CopyPanel } from "./copy-panel";
import { HistorySheet } from "./history-sheet";

const tones = ["Elegant & warm", "Confident & expressive", "Minimal & understated", "Festive"];

/** The no-set state: choose a treatment, how many visuals and tones, see the price, then generate (FR-050, FR-051). */
function CreateSet({ onCreate, canEdit }: { onCreate: (treatment: Treatment, count: number) => void; canEdit: boolean }) {
  const [treatment, setTreatment] = useState<Treatment>("lifestyle");
  const [count, setCount] = useState(4);
  const [picked, setPicked] = useState<string[]>([tones[0]]);
  const cost = count * rates.visual;

  return (
    <Card role="region" aria-labelledby="create-title" className="mx-auto max-w-3xl">
      <CardHeader className="flex items-start gap-3">
        <IconTile icon={VisualsIcon} tone="creative" />
        <div className="space-y-1">
          <SectionTitle id="create-title">Create your ad set</SectionTitle>
          <p className="text-sm text-muted-foreground">AdAura makes the visuals and three texts together, from your approved plan and product.</p>
        </div>
      </CardHeader>
      <CardContent className="grid gap-6">
        <fieldset className="grid gap-2.5">
          <legend className="mb-2 text-sm font-bold">Visual treatment</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {treatments.map((t) => (
              <label
                key={t.id}
                className={cn(
                  "grid cursor-pointer gap-1 rounded-2xl border-[1.5px] p-4",
                  treatment === t.id ? "border-foreground bg-sun-soft" : "border-border hover:bg-muted/50",
                )}
              >
                <span className="flex items-center gap-2 font-bold">
                  <input type="radio" name="treatment" checked={treatment === t.id} onChange={() => setTreatment(t.id)} className="size-4 accent-foreground" />
                  {t.label}
                </span>
                <span className="text-sm text-muted-foreground">{t.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-4">
          <span id="count-label" className="text-sm font-bold">
            Number of visuals
          </span>
          <div role="group" aria-labelledby="count-label" className="flex items-center gap-1 rounded-xl bg-muted p-1">
            <Button size="icon" variant="ghost" className="size-9" onClick={() => setCount(Math.max(3, count - 1))} disabled={count <= 3} aria-label="One fewer visual">
              −
            </Button>
            <output aria-live="polite" className="w-8 text-center text-lg font-extrabold tabular-nums">
              {count}
            </output>
            <Button size="icon" variant="ghost" className="size-9" onClick={() => setCount(Math.min(5, count + 1))} disabled={count >= 5} aria-label="One more visual">
              +
            </Button>
          </div>
          <span className="text-sm text-muted-foreground">Between 3 and 5.</span>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-bold">Text tones</legend>
          <div className="flex flex-wrap gap-2">
            {tones.map((tone) => {
              const on = picked.includes(tone);
              return (
                <button
                  key={tone}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked(on ? picked.filter((p) => p !== tone) : [...picked, tone])}
                  className={cn("h-9 rounded-full px-4 text-sm font-bold", on ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground")}
                >
                  {tone}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/60 p-4">
          <p className="text-sm">
            <strong className="font-bold">{count} visuals</strong> at {rates.visual} credits each, and three texts included.
            <span className="block text-muted-foreground">Charged per visual that is stored. A visual that fails is not charged.</span>
          </p>
          <div className="flex items-center gap-3">
            <CostTag credits={cost} />
            <Button disabled={!canEdit || picked.length === 0} onClick={() => onCreate(treatment, count)}>
              <SparkleIcon />
              Generate visuals and copy
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

type Action = { visual: string; kind: "instruction" | "regenerate" | "crop" | "overlay" } | null;

/** The creative studio (UI contract 07, FR-050–066). Preview only: every action updates local state. */
export function Studio({ campaignId, canEdit, startEmpty, approved }: { campaignId: string; canEdit: boolean; startEmpty?: boolean; approved?: boolean }) {
  const [hasSet, setHasSet] = useState(!startEmpty);
  const [items, setItems] = useState<Visual[]>(sampleVisuals);
  const [selectedVisual, setSelectedVisual] = useState("v-1");
  const [selectedCopy, setSelectedCopy] = useState("t-1");
  const [focus, setFocus] = useState("v-1");
  const [aspect, setAspect] = useState<"1:1" | "4:5">("4:5");
  const [action, setAction] = useState<Action>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!hasSet) {
    return (
      <CreateSet
        canEdit={canEdit}
        onCreate={() => {
          setHasSet(true);
          setNotice("Your set is ready: 3 of 4 visuals and 3 texts. One visual can be generated again.");
        }}
      />
    );
  }

  const current = items.find((v) => v.id === focus) ?? items[0];
  const missing = items.filter((v) => v.status === "missing");
  const changed = !saved;

  function work(id: string, label: string) {
    setItems((list) => list.map((v) => (v.id === id ? { ...v, status: "working" } : v)));
    setAction(null);
    setSaved(false);
    setNotice(`${label}… the current version stays until the new one is ready.`);
    window.setTimeout(() => {
      setItems((list) =>
        list.map((v) => (v.id === id ? { ...v, status: "ready", version: v.version + 1, src: v.src ?? sampleImages.studio, review: "pending" } : v)),
      );
      setNotice("New version ready. The review is running.");
    }, 2200);
  }

  return (
    <>
      <section aria-label="Inputs for this set" className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-card px-5 py-3.5 text-sm">
        <span className="font-bold">Built from</span>
        <span>Plan version 2 · approved</span>
        <span>Fitting v2 · Areeba</span>
        <span>Brand profile v3</span>
        <span>Lifestyle · 4 visuals</span>
        <Link href={`/campaigns/${campaignId}/products`} className="ml-auto font-bold underline underline-offset-2">
          Change inputs
        </Link>
      </section>

      {approved && (
        <FormMessage tone="info" className="mb-5">
          This selection is approved (G2). Changing a visual or text, or the selection, withdraws that approval and needs a new one.
        </FormMessage>
      )}

      <div aria-live="polite" className="mb-5 empty:hidden">
        {notice && <FormMessage tone="success">{notice}</FormMessage>}
      </div>

      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="studio-board grid min-w-0 gap-6">
          <Card role="region" aria-labelledby="visuals-title">
            <CardHeader className="flex flex-wrap items-center gap-3">
              <IconTile icon={VisualsIcon} tone="creative" />
              <div className="min-w-0 flex-1">
                <SectionTitle id="visuals-title">Visual direction</SectionTitle>
                <p className="text-sm text-muted-foreground">Choose one visual for the ad. Select a tile to see it large.</p>
              </div>
              <div role="group" aria-label="Preview shape" className="flex rounded-xl bg-muted p-1">
                {(["1:1", "4:5"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={aspect === a}
                    onClick={() => setAspect(a)}
                    className={cn("h-8 rounded-lg px-3 text-sm font-bold", aspect === a ? "bg-card shadow-sm" : "text-muted-foreground")}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="grid gap-5">
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {items.map((v) => {
                  const chosen = v.id === selectedVisual;
                  return (
                    <li key={v.id}>
                      {v.status === "missing" ? (
                        <div className="grid aspect-[4/5] place-items-center rounded-2xl border-2 border-dashed border-foreground/20 p-3 text-center text-xs text-muted-foreground">
                          <span>
                            <strong className="block text-sm text-foreground">Visual {v.slot}</strong>
                            Not generated. The image service timed out; nothing was charged.
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setFocus(v.id)}
                          aria-pressed={focus === v.id}
                          aria-label={`Visual ${v.slot}, version ${v.version}${chosen ? ", chosen for the ad" : ""}`}
                          className={cn(
                            "relative block aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted ring-offset-2 ring-offset-card",
                            focus === v.id ? "ring-[3px] ring-foreground" : "ring-0",
                          )}
                        >
                          {v.src && <Image src={v.src} alt="" fill sizes="200px" className={cn("object-cover", v.status === "working" && "opacity-40")} />}
                          <span className="absolute top-2 left-2 rounded-full bg-card/90 px-2 py-0.5 text-[0.6875rem] font-bold">Visual {v.slot}</span>
                          {chosen && (
                            <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-sun" aria-hidden="true">
                              <CheckIcon className="size-3.5" strokeWidth={2.8} />
                            </span>
                          )}
                          <span className="absolute bottom-2 left-2">
                            {v.status === "working" ? (
                              <Badge variant="info">Working on it…</Badge>
                            ) : v.review === "pending" || !v.review ? (
                              <Badge variant="muted">Reviewing…</Badge>
                            ) : (
                              <ScoreChip score={v.review.score} />
                            )}
                          </span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {missing.length > 0 && canEdit && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="outline" onClick={() => missing.forEach((m) => work(m.id, `Generating visual ${m.slot}`))}>
                    <SparkleIcon />
                    Generate the missing {missing.length}
                  </Button>
                  <CostTag credits={missing.length * rates.visual} />
                </div>
              )}
            </CardContent>
          </Card>

          {current && current.status !== "missing" && (
            <Card role="region" aria-labelledby="focus-title">
              <CardContent className="grid gap-5 pt-6 min-[1350px]:grid-cols-[minmax(0,18rem)_1fr]">
                <div className={cn("relative mx-auto w-full overflow-hidden rounded-2xl bg-muted", aspect === "1:1" ? "aspect-square" : "aspect-[4/5]")}>
                  {current.src && <Image src={current.src} alt={`Visual ${current.slot}, version ${current.version}`} fill sizes="620px" className="object-cover" />}
                </div>
                <div className="grid content-start gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="focus-title" className="text-lg font-extrabold">
                      Visual {current.slot} · version {current.version}
                    </h3>
                    <HistorySheet item={`visual ${current.slot}`} entries={visualHistory} canEdit={canEdit} onRestore={(n) => setNotice(`Version ${n} restored as a new version.`)} />
                  </div>
                  {current.review && current.review !== "pending" ? (
                    <div className="grid gap-2 rounded-2xl bg-muted/60 p-4 text-sm">
                      <span className="flex items-center gap-2 font-bold">
                        Review <ScoreChip score={current.review.score} />
                      </span>
                      <p>{current.review.reason}</p>
                      <p className="text-muted-foreground">
                        <strong className="text-foreground">One improvement:</strong> {current.review.recommendation.text}
                      </p>
                    </div>
                  ) : (
                    <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">The review is running. You can choose this visual meanwhile.</p>
                  )}
                  {canEdit && (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant={current.id === selectedVisual ? "sun" : "default"}
                          onClick={() => {
                            setSelectedVisual(current.id);
                            setSaved(false);
                          }}
                          aria-pressed={current.id === selectedVisual}
                        >
                          <CheckIcon strokeWidth={2.4} />
                          {current.id === selectedVisual ? "Chosen for the ad" : "Choose this visual"}
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-2" role="group" aria-label={`Change visual ${current.slot}`}>
                        {(
                          [
                            { kind: "instruction", label: "Change with an instruction", credits: rates.instruction },
                            { kind: "regenerate", label: "Make a new version", credits: rates.visual },
                            { kind: "crop", label: "Crop", credits: 0 },
                            { kind: "overlay", label: "Add an overlay", credits: 0 },
                          ] as const
                        ).map((a) => (
                          <Button
                            key={a.kind}
                            size="sm"
                            variant={action?.kind === a.kind ? "secondary" : "outline"}
                            onClick={() => setAction(action?.kind === a.kind ? null : { visual: current.id, kind: a.kind })}
                            aria-expanded={action?.kind === a.kind}
                            disabled={current.status === "working"}
                          >
                            {a.kind === "instruction" ? <EditIcon /> : a.kind === "regenerate" ? <SparkleIcon /> : null}
                            {a.label}
                            <span className="text-muted-foreground">· {a.credits === 0 ? "free" : `${a.credits} cr`}</span>
                          </Button>
                        ))}
                      </div>
                      {action && (
                        <form
                          className="grid gap-3 rounded-2xl border-[1.5px] border-border p-4"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const labels = { instruction: "Changing the visual", regenerate: "Making a new version", crop: "Cropping", overlay: "Adding the overlay" };
                            work(current.id, labels[action.kind]);
                          }}
                        >
                          {action.kind === "instruction" && (
                            <>
                              <label htmlFor="instruction" className="text-sm font-bold">
                                What should change?
                              </label>
                              <Textarea id="instruction" rows={2} maxLength={300} defaultValue={current.review && current.review !== "pending" ? current.review.recommendation.text : ""} />
                            </>
                          )}
                          {action.kind === "crop" && <p className="text-sm">Crop to {aspect} around the garment. The original stays in the history.</p>}
                          {action.kind === "overlay" && (
                            <>
                              <label htmlFor="overlay" className="text-sm font-bold">
                                Overlay text
                              </label>
                              <Textarea id="overlay" rows={1} maxLength={40} placeholder="e.g. New collection" />
                            </>
                          )}
                          {action.kind === "regenerate" && <p className="text-sm">A fresh version from the same inputs. The current one stays in the history.</p>}
                          {current.id === selectedVisual && (
                            <p className="flex items-start gap-2 text-sm text-warning">
                              <WarningIcon className="mt-0.5 size-4 shrink-0" />
                              This visual is chosen. Changing it makes a new version, and a later approval covers the new one.
                            </p>
                          )}
                          {approved && <p className="text-sm font-bold text-danger">This will withdraw: content approval.</p>}
                          <div className="flex items-center gap-2">
                            <Button type="submit" size="sm">
                              Confirm
                            </Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setAction(null)}>
                              Cancel
                            </Button>
                          </div>
                        </form>
                      )}
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div id="copy" className="grid min-w-0 gap-5">
          <section className="campaign-panel wash">
            <h2>Your ad so far</h2>
            <p className="my-3 text-sm text-muted-foreground">Visual {items.find(v => v.id === selectedVisual)?.slot} · {copyVariants.find(c => c.id === selectedCopy)?.label}</p>
            <Button asChild className="w-full"><Link href={`/campaigns/${campaignId}/review`}>Preview ad →</Link></Button>
          </section>
          <CopyPanel
            variants={copyVariants}
            selected={selectedCopy}
            onSelect={(id) => {
              setSelectedCopy(id);
              setSaved(false);
            }}
            canEdit={canEdit}
          />
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-5 py-4">
        <p className="text-sm">
          <strong className="font-bold">Your selection:</strong> Visual {items.find((v) => v.id === selectedVisual)?.slot} ·{" "}
          {copyVariants.find((c) => c.id === selectedCopy)?.label}
          {saved && <span className="text-muted-foreground"> · saved</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button
              variant="outline"
              disabled={!changed}
              onClick={() => {
                setSaved(true);
                setNotice("Selection saved.");
              }}
            >
              Save selection
            </Button>
          )}
          <Button asChild>
            <Link href={`/campaigns/${campaignId}/review`}>Review selected content</Link>
          </Button>
        </div>
      </div>
    </>
  );
}
