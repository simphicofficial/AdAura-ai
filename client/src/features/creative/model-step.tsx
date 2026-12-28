"use client";

import Image from "next/image";
import { useState } from "react";
import { DecisionPanel, Eyebrow, FormMessage, SectionTitle } from "@/components/app/page";
import { FormField } from "@/components/app/form";
import { IconTile } from "@/components/app/sunny";
import { CheckIcon, SparkleIcon, TeamIcon, UploadIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { CostTag } from "@/features/preview/preview-notice";
import { rates, sampleImages, type SampleModel } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { StepFooter } from "./creative-steps";

const statusBadge = {
  ready: <Badge variant="success">Ready</Badge>,
  generating: <Badge variant="info">Generating…</Badge>,
  failed: <Badge variant="danger">Failed</Badge>,
};

/**
 * The fashion model step (FR-042, D35): upload your own model with consent, or generate one; then choose
 * the model this campaign uses. Preview only: the library and actions are local to this tab.
 */
export function ModelStep({ campaignId, initial, canEdit }: { campaignId: string; initial: SampleModel[]; canEdit: boolean }) {
  const [models, setModels] = useState(initial);
  const [selected, setSelected] = useState<string | null>(initial.find(model => model.status === "ready")?.id ?? null);
  const [source, setSource] = useState<"generate" | "upload">("generate");
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const chosen = models.find((model) => model.id === selected);

  function generate(form: FormData) {
    const name = String(form.get("display_name") || "New model");
    const id = `m-${models.length + 1}`;
    setModels([{ id, name, source: "generated", status: "generating", detail: String(form.get("pose_label")) }, ...models]);
    setMessage({ tone: "success", text: `Generating ${name}. This usually takes under a minute.` });
    window.setTimeout(() => {
      setModels((list) => list.map((m) => (m.id === id ? { ...m, status: "ready", src: sampleImages.model } : m)));
    }, 2500);
  }

  function upload(form: FormData) {
    if (!form.get("consent")) {
      setMessage({ tone: "error", text: "Confirm that you have the model's permission before uploading." });
      return;
    }
    const file = form.get("model_photo");
    if (!(file instanceof File) || file.size === 0) {
      setMessage({ tone: "error", text: "Choose a photo of the model." });
      return;
    }
    const name = String(form.get("display_name") || "Own photo");
    setModels([{ id: `m-${models.length + 1}`, name, source: "upload", status: "ready", src: URL.createObjectURL(file), detail: "Uploaded photo" }, ...models]);
    setMessage({ tone: "success", text: `${name} was added to your models.` });
  }

  return (
    <>
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="grid min-w-0 gap-6">
          <Card role="region" aria-labelledby="library-title">
            <CardHeader>
              <SectionTitle id="library-title">Your models</SectionTitle>
              <p className="text-sm text-muted-foreground">Models belong to the business and can be reused across campaigns.</p>
            </CardHeader>
            <CardContent>
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {models.map((model) => {
                  const isChosen = model.id === selected;
                  return (
                    <li key={model.id} className={cn("overflow-hidden rounded-2xl bg-muted ring-2", isChosen ? "ring-foreground" : "ring-transparent")}>
                      <div className="relative grid aspect-[4/5] place-items-center">
                        {model.src ? (
                          <Image src={model.src} alt={`Model ${model.name}`} fill sizes="240px" className="object-cover" unoptimized={model.src.startsWith("blob:")} />
                        ) : model.status === "generating" ? (
                          <span className="size-10 animate-spin rounded-full border-4 border-foreground/15 border-t-foreground" aria-hidden="true" />
                        ) : (
                          <TeamIcon className="size-10 text-muted-foreground" />
                        )}
                        {isChosen && (
                          <span className="absolute top-2 left-2 inline-flex h-6 items-center gap-1 rounded-full bg-sun px-2.5 text-xs font-bold">
                            <CheckIcon className="size-3" strokeWidth={2.6} />
                            Selected
                          </span>
                        )}
                      </div>
                      <div className="grid gap-2 bg-card p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-bold">{model.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {model.source === "upload" ? "Your photo" : "Generated"} · {model.detail}
                            </p>
                          </div>
                          {statusBadge[model.status]}
                        </div>
                        {model.failure && <p className="text-xs text-danger">{model.failure}</p>}
                        {canEdit &&
                          (model.status === "ready" ? (
                            <Button size="sm" variant={isChosen ? "secondary" : "outline"} onClick={() => setSelected(model.id)} aria-pressed={isChosen}>
                              {isChosen ? "Selected" : `Use ${model.name}`}
                            </Button>
                          ) : model.status === "failed" ? (
                            <Button size="sm" variant="ghost" onClick={() => setModels(models.filter((m) => m.id !== model.id))}>
                              Remove
                            </Button>
                          ) : null)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
          {canEdit && (
            <Card role="region" aria-labelledby="source-title">
              <CardHeader className="flex items-start gap-3">
                <IconTile icon={TeamIcon} tone="approval" />
                <div className="space-y-1">
                  <SectionTitle id="source-title">Add a model</SectionTitle>
                  <p className="text-sm text-muted-foreground">Use a photo of your own model, or let AdAura create one.</p>
                </div>
              </CardHeader>
              <CardContent className="grid gap-5">
                <div role="radiogroup" aria-label="Model source" className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      { id: "generate", title: "Generate with AI", text: "Describe the look and pose.", icon: SparkleIcon },
                      { id: "upload", title: "Upload your own model", text: "A clear, full-length photo.", icon: UploadIcon },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] p-4 transition-colors",
                        source === option.id ? "border-foreground bg-sun-soft" : "border-border hover:bg-muted/50",
                      )}
                    >
                      <input
                        type="radio"
                        name="model_source"
                        value={option.id}
                        checked={source === option.id}
                        onChange={() => setSource(option.id)}
                        className="mt-1 size-4 accent-foreground"
                      />
                      <span className="grid gap-0.5">
                        <span className="flex items-center gap-2 font-bold">
                          <option.icon className="size-4" />
                          {option.title}
                        </span>
                        <span className="text-sm text-muted-foreground">{option.text}</span>
                      </span>
                    </label>
                  ))}
                </div>

                <div aria-live="polite" className="empty:hidden">
                  {message && (
                    <FormMessage tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
                      {message.text}
                    </FormMessage>
                  )}
                </div>

                {source === "generate" ? (
                  <form
                    className="grid gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const pose = event.currentTarget.querySelector<HTMLSelectElement>("#pose");
                      form.set("pose_label", pose?.selectedOptions[0]?.text ?? "");
                      generate(form);
                    }}
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label="Display name" htmlFor="display_name">
                        <Input id="display_name" name="display_name" placeholder="e.g. Areeba" maxLength={60} />
                      </FormField>
                      <FormField label="Pose" htmlFor="pose">
                        <NativeSelect id="pose" name="pose" defaultValue="standing_front">
                          <NativeSelectOption value="standing_front">Standing · front view</NativeSelectOption>
                          <NativeSelectOption value="standing_three_quarter">Standing · three-quarter view</NativeSelectOption>
                        </NativeSelect>
                      </FormField>
                    </div>
                    <FormField label="Appearance" htmlFor="appearance" hint="Age range, skin tone, hair. Keep it respectful and specific.">
                      <Textarea id="appearance" name="appearance" rows={2} maxLength={300} placeholder="Woman in her late twenties, warm brown skin, long dark hair" />
                    </FormField>
                    <FormField label="Model direction" htmlFor="direction" optional>
                      <Textarea id="direction" name="direction" rows={2} maxLength={300} placeholder="Calm, elegant expression; neutral studio light" />
                    </FormField>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="submit">
                        <SparkleIcon />
                        Generate model
                      </Button>
                      <CostTag credits={rates.model} />
                      <span className="text-xs text-muted-foreground">Charged only when the model image is stored.</span>
                    </div>
                  </form>
                ) : (
                  <form
                    className="grid gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      upload(new FormData(event.currentTarget));
                    }}
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label="Model photo" htmlFor="model_photo" hint="JPG or PNG, up to 10 MB, full length.">
                        <Input id="model_photo" name="model_photo" type="file" accept="image/jpeg,image/png" className="h-auto py-2" />
                      </FormField>
                      <FormField label="Display name" htmlFor="upload_name">
                        <Input id="upload_name" name="display_name" placeholder="e.g. Sana" maxLength={60} />
                      </FormField>
                    </div>
                    <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-3.5 text-sm">
                      <input type="checkbox" name="consent" className="mt-0.5 size-4 accent-foreground" />
                      <span>
                        <strong className="font-bold">I have this person&apos;s permission</strong> to use their photo in advertising for this
                        business. AdAura stores the confirmation with the photo.
                      </span>
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="submit" variant="outline">
                        <UploadIcon />
                        Upload model
                      </Button>
                      <CostTag credits={0} />
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>
          )}


        </div>

        <DecisionPanel light aria-labelledby="chosen-title" className="xl:sticky xl:top-6">
          <Eyebrow className="text-muted-foreground">Model for this campaign</Eyebrow>
          <h2 id="chosen-title" className="text-xl font-extrabold">
            {chosen ? chosen.name : "No model chosen yet"}
          </h2>
          <div className="relative grid aspect-[4/5] place-items-center overflow-hidden rounded-2xl bg-card">
            {chosen?.src ? (
              <Image src={chosen.src} alt={`Selected model ${chosen.name}`} fill sizes="360px" className="object-contain" unoptimized={chosen.src.startsWith("blob:")} />
            ) : (
              <p className="max-w-52 text-center text-sm text-muted-foreground">Choose a ready model from your models to preview it here.</p>
            )}
          </div>
          {chosen && (
            <p className="flex items-center gap-2 text-sm">
              <span className="inline-flex h-6 items-center gap-1 rounded-full bg-sun px-2.5 text-xs font-bold text-foreground">
                <CheckIcon className="size-3" strokeWidth={2.6} />
                Model selected
              </span>
              {chosen.detail}
            </p>
          )}
          <p className="text-sm text-muted-foreground">Your campaign garment is applied in the next step.</p>
        </DecisionPanel>
      </div>
      <StepFooter
        back={{ href: `/campaigns/${campaignId}/products`, label: "Back to product images" }}
        next={{
          href: `/campaigns/${campaignId}/fitting`,
          label: "Continue to product fitting",
          disabled: !chosen,
          hint: chosen ? undefined : "Choose a model to continue.",
        }}
      />
    </>
  );
}
