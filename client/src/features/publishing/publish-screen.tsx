"use client";

import { useOrganization } from "@clerk/nextjs";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "@/components/app/toast";
import { Button } from "@/components/ui/button";
import { type Channel, type Post, type ScheduleLocal, useCampaignLocal } from "@/features/campaigns/campaign-local";
import { DeliveryDialog } from "@/features/campaigns/delivery-dialog";
import { Artboard } from "@/features/creative/artboard";
import { destination } from "@/features/creative/drafts";
import { backdrops } from "@/features/creative/studio-canvas";
import { usePictureSize } from "@/features/creative/use-picture-size";
import { formatDay, formatMoney } from "@/features/shared/format";
import { CampaignScore } from "./campaign-score";
import { addDays, buildPosts, channels, clock, offers, sum, timesOf, today, validHandle } from "./planner";
import { PostingCalendar } from "./posting-calendar";

type Props = {
  campaign: { id: string; name: string; product: string; objective: string };
  brand: string;
  plan: { audience: string; starts_on: string; days: number; total: number; currency: string; occasion: string };
  ad: { src: string | undefined; headline: string; caption: string; description: string; hashtags: string; cta: string };
  canEdit: boolean;
};

const presets = [10_000, 20_000, 50_000];

function Panel({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const id = `publish-${number}`;
  return (
    <section aria-labelledby={id} className="pub-card pub-section">
      <div className="pub-heading">
        <b aria-hidden="true">0{number}</b>
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pub-row">
      <p>{label}</p>
      <strong>{children}</strong>
    </div>
  );
}

/**
 * Publish, as in the prototype: budget and dates, an allocation, accounts, a posting calendar and a last
 * approval. The API has no publishing yet, so the plan stays in this browser and nothing reaches Meta
 * (docs/agent/CONFLICTS.md). Every text on the screen that could sound otherwise says so.
 */
export function PublishScreen({ campaign, brand, plan, ad, canEdit }: Props) {
  const { local, change } = useCampaignLocal(campaign.id);
  const { organization } = useOrganization();
  const business = organization?.name ?? (brand || campaign.name);
  const money = (amount: number) => formatMoney(amount * 100, plan.currency);
  const url = destination(local.content?.url ?? "");
  const size = usePictureSize(ad.src);
  const { overlay = "None", overlayText = "" } = local.image ?? {};

  const tomorrow = addDays(today(), 1);
  const start = plan.starts_on > today() ? plan.starts_on : tomorrow;
  const saved: ScheduleLocal = local.schedule ?? {
    start,
    end: addDays(start, plan.days - 1),
    total: plan.total,
    frequency: 3,
    variant: 0,
    share: 50,
    channels: ["Facebook", "Instagram"],
    posts: [],
    status: "Draft",
  };
  const generated = saved.posts.length > 0;
  const handle = saved.instagram ?? `@${business.replace(/[^\p{L}\p{N}_.]+/gu, "").toLowerCase()}`;
  /** What is in a number field while it is being typed, which may be nothing. */
  const [typed, setTyped] = useState<Partial<Record<"total" | "frequency" | "share", string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [checks, setChecks] = useState<[string, boolean][]>([]);
  const [ask, setAsk] = useState<"Paused" | "Scheduled" | "Ended" | null>(null);

  const store = (next: Partial<ScheduleLocal>) => change({ schedule: { ...saved, ...next } });
  function reset() {
    setAgreed(false);
    setChecks([]);
    setError(null);
  }
  /** Another budget or other dates need a new schedule. */
  function settings(next: Partial<ScheduleLocal>) {
    reset();
    store({ ...next, posts: [] });
  }
  function generate(next: Partial<ScheduleLocal> = {}, reveal = false) {
    reset();
    const wanted = { ...saved, ...next };
    const built = buildPosts({ ...wanted, now: Boolean(wanted.now) && wanted.channels.includes("Facebook") });
    if ("error" in built) return setError(built.error);
    setTyped({});
    store({ ...next, posts: built.posts, status: "Draft" });
    if (reveal) requestAnimationFrame(() => document.getElementById("publish-2")?.scrollIntoView({ block: "start" }));
  }

  function toggle(channel: Channel) {
    const next = channels.filter((each) => (each === channel ? !saved.channels.includes(each) : saved.channels.includes(each)));
    if (!next.length) return toast("Keep at least one placement.", "warning");
    generate({ channels: next, now: saved.now && next.includes("Facebook") });
  }

  function move(post: Post, date: string, time: string): boolean {
    const taken = saved.posts.some((each) => each.id !== post.id && each.platform === post.platform && each.date === date && each.time === time);
    if (!time || date < saved.start || date > saved.end || `${date}T${time}` <= clock() || taken) {
      toast(taken ? "That platform already has a post at this time." : "Choose a future slot within the campaign dates.", "warning");
      return false;
    }
    reset();
    store({ posts: saved.posts.map((each) => (each.id === post.id ? { ...each, date, time } : each)) });
    toast(`Moved to ${formatDay(date)} at ${time} PKT.`, "success");
    return true;
  }

  function validate() {
    if (!agreed || !generated) return;
    const ratio = typeof size === "object" ? size.width / size.height : 0;
    const instagram = saved.channels.includes("Instagram");
    const tests: [string, boolean][] = [
      // This page only opens for an approved ad.
      ["Ad approval", true],
      ["Image format", ratio >= 0.8 && ratio <= 1.92],
      ["Headline and caption", Boolean(ad.headline.trim() && ad.caption.trim()) && ad.headline.length <= 40 && (!instagram || [ad.caption, ad.description, ad.hashtags].join("\n").length <= 2200)],
      ["Destination", Boolean(url)],
      ["Platform accounts", !instagram || validHandle(handle)],
      ["Schedule and budget", saved.posts.every((post) => post.now || `${post.date}T${post.time}` > clock()) && sum(saved.posts) === saved.total && Object.keys(typed).length === 0],
    ];
    setChecks(tests);
    if (tests.some(([, passed]) => !passed)) return;
    store({ status: "Scheduled", posts: saved.posts.map((post) => ({ ...post, state: "Scheduled" })) });
    toast("Schedule saved in this browser. Nothing was sent to Meta.", "success");
    requestAnimationFrame(() => document.querySelector(".pub")?.scrollIntoView({ block: "start" }));
  }

  if (generated && saved.status !== "Draft") {
    const paused = saved.status === "Paused";
    const ended = saved.status === "Ended";
    return (
      <div className="pub pub-c">
        <section aria-label="Schedule" className="pub-card pub-hero">
          <small>{ended ? "Campaign ended" : paused ? "Campaign paused" : "Validation passed · Not sent to Meta yet"}</small>
          <h2>{campaign.name}</h2>
          <p>{ended ? "No further posts will run." : "This schedule is kept in this browser until publishing is connected."} No ads or payments were sent to Meta.</p>
          <div className="schedule-stats">
            <Row label="Budget">{money(saved.total)}</Row>
            <Row label="Posted">{saved.posts.filter((post) => post.state === "Posted").length}</Row>
            <Row label={paused ? "On hold" : "Scheduled"}>{saved.posts.filter((post) => post.state === "Scheduled").length}</Row>
          </div>
        </section>
        <PostingCalendar schedule={saved} money={money} onMove={canEdit && !ended ? move : undefined} />
        <div className="pub-top">
          <Link href="/campaigns" className="pub-link">
            ← Back to campaigns
          </Link>
          {canEdit && !ended && (
            <>
              <button type="button" className="pub-option" onClick={() => setAsk(paused ? "Scheduled" : "Paused")}>
                {paused ? "Resume campaign" : "Pause campaign"}
              </button>
              <button type="button" className="pub-option" onClick={() => setAsk("Ended")}>
                End campaign
              </button>
            </>
          )}
        </div>
        {ask && <DeliveryDialog id={campaign.id} name={campaign.name} to={ask} onClose={() => setAsk(null)} />}
      </div>
    );
  }

  const both = saved.channels.length === 2;
  const notes = {
    competitor: saved.notes?.competitor ?? local.content?.competitor ?? "",
    focus: saved.notes?.focus ?? local.content?.focus ?? "",
    difference: saved.notes?.difference ?? local.content?.difference ?? "",
    trend: saved.notes?.trend ?? plan.occasion,
  };
  const number = (key: "total" | "frequency" | "share", max: number, apply: (value: number) => void) => ({
    type: "number",
    min: 1,
    max,
    value: typed[key] ?? String(saved[key]),
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setTyped({ ...typed, [key]: value });
      if (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= max) apply(Number(value));
    },
  });

  return (
    <div className="pub pub-c">
      <div className="pub-grid">
        <fieldset disabled={!canEdit} className="pub-stack">
          <legend className="sr-only">Schedule</legend>
          <Panel number={1} title="Budget & dates">
            <div className="pub-fields">
              <label className="pub-field">
                Total campaign budget ({plan.currency})
                <input {...number("total", 999_999_999, (total) => (setTyped({}), settings({ total })))} />
              </label>
              <div role="group" aria-label="Budget suggestions" className="pub-presets">
                {presets.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    className="pub-option"
                    aria-pressed={saved.total === amount}
                    onClick={() => {
                      setTyped({});
                      settings({ total: amount });
                    }}
                  >
                    {money(amount)}
                  </button>
                ))}
              </div>
              <div className="pub-pair">
                <label className="pub-field">
                  First scheduled day
                  <input type="date" min={tomorrow} value={saved.start} onChange={(event) => event.target.value && settings({ start: event.target.value })} />
                </label>
                <label className="pub-field">
                  End date
                  <input type="date" min={saved.start} value={saved.end} onChange={(event) => event.target.value && settings({ end: event.target.value })} />
                </label>
              </div>
              <p>Choose up to 365 days. All times are Pakistan time (PKT).</p>
              {error && <p role="alert">{error}</p>}
              {canEdit && (
                <Button onClick={() => (typed.total === undefined ? generate({}, true) : setError("Enter a whole budget of at least 1."))}>{generated ? "Regenerate schedule" : "Generate posting schedule →"}</Button>
              )}
            </div>
          </Panel>

          {!generated ? (
            <section aria-label="Campaign overview" className="pub-card pub-fields">
              <small>Campaign overview</small>
              <h2>{campaign.name}</h2>
              <Row label="Objective">{campaign.objective}</Row>
              <Row label="Audience">{plan.audience}</Row>
              <p>Generate a schedule to compare two allocation plans. You can adjust the posting frequency and move individual posts before approval.</p>
            </section>
          ) : (
            <>
              <div className="scroll-mt-4">
                <Panel number={2} title="Allocation plan">
                  <div className="pub-fields">
                    <div className="pub-options">
                      {offers.map((offer, index) => (
                        <button
                          key={offer.name}
                          type="button"
                          className="pub-option schedule-plan"
                          aria-pressed={saved.variant === index}
                          onClick={() => generate({ variant: index, frequency: offer.frequency, share: offer.share })}
                        >
                          <small>Plan 0{index + 1}</small>
                          <h2>{offer.name}</h2>
                          <p>{offer.text}</p>
                          <strong>{offer.frequency} posts / week per platform</strong>
                          <p>{both ? `FB ${offer.share}% · IG ${100 - offer.share}%` : `100% · ${saved.channels[0]}`}</p>
                        </button>
                      ))}
                    </div>
                    <div className="pub-pair">
                      <label className="pub-field">
                        Posts per week per platform
                        <input {...number("frequency", 7, (frequency) => generate({ frequency }))} />
                      </label>
                      {both && (
                        <label className="pub-field">
                          Facebook share (%)
                          <input {...number("share", 99, (share) => generate({ share }))} />
                        </label>
                      )}
                    </div>
                    <div className="schedule-split">
                      {saved.channels.map((channel) => {
                        const posts = saved.posts.filter((post) => post.platform === channel);
                        return (
                          <Row key={channel} label={`${channel} · ${posts.length} ${posts.length === 1 ? "post" : "posts"}`}>
                            {money(sum(posts))}
                          </Row>
                        );
                      })}
                    </div>
                    <p>{timesOf(saved.posts).join("\n")}</p>
                    <p>Suggested times use example engagement patterns. Actual audience activity may differ.</p>
                  </div>
                </Panel>
              </div>
              <Panel number={3} title="Accounts & placement">
                <div className="pub-fields">
                  <div role="group" aria-label="Placements" className="pub-options">
                    {channels.map((channel) => (
                      <button key={channel} type="button" className="pub-option" aria-pressed={saved.channels.includes(channel)} onClick={() => toggle(channel)}>
                        <span aria-hidden="true" />
                        {channel}
                      </button>
                    ))}
                  </div>
                  <label className="pub-field">
                    Meta ad account
                    <select>
                      <option>{business}, Main</option>
                    </select>
                  </label>
                  <div className="pub-pair pub-identities">
                    {saved.channels.includes("Facebook") && (
                      <label className="pub-field">
                        Facebook page
                        <select>
                          <option>{business}</option>
                        </select>
                      </label>
                    )}
                    {saved.channels.includes("Instagram") && (
                      <label className="pub-field">
                        Instagram profile
                        <input
                          maxLength={64}
                          value={handle}
                          onChange={(event) => {
                            reset();
                            store({ instagram: event.target.value });
                          }}
                        />
                      </label>
                    )}
                  </div>
                  <p>
                    Example accounts, until yours are connected.{" "}
                    <Link href="/accounts" className="pub-link">
                      Ad accounts
                    </Link>
                  </p>
                  {saved.channels.includes("Facebook") && (
                    <label className="pub-consent">
                      <input type="checkbox" checked={Boolean(saved.now)} onChange={(event) => generate({ now: event.target.checked })} />
                      Post the first Facebook ad now after approval
                    </label>
                  )}
                </div>
              </Panel>
            </>
          )}
        </fieldset>
        <div className="pub-stack pub-side">
          <Proof
            {...{ business, handle, ad, url }}
            channels={saved.channels}
            preferred={local.content?.platform === "Instagram" ? "Instagram" : "Facebook"}
            reviewHref={`/campaigns/${campaign.id}/review`}
            art={ad.src ? <Artboard scene={{ finished: ad.src, backdrop: backdrops[0], overlay: { spot: overlay, text: overlayText } }} label={`Approved picture for ${campaign.product}`} /> : null}
          />
        </div>
      </div>

      {generated && (
        <>
          <PostingCalendar schedule={saved} money={money} onMove={canEdit ? move : undefined} />
          <CampaignScore
            input={{ campaignId: campaign.id, objective: campaign.objective, product: campaign.product, audience: plan.audience, approved: true, picture: typeof size === "object" ? size : null, copy: ad, url, schedule: saved, handle, notes }}
            onNote={(key, value) => store({ notes: { ...notes, [key]: value } })}
          />
          <section aria-labelledby="final-title" className="pub-card pub-decision">
            <h2 id="final-title">Final approval</h2>
            <div className="schedule-summary">
              <Row label="Total budget">{money(saved.total)}</Row>
              <Row label="Posts">{saved.posts.length}</Row>
              <Row label="Placement">{saved.channels.join(" + ")}</Row>
            </div>
            {canEdit ? (
              <>
                <label className="pub-consent">
                  <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />I approve this creative, posting schedule and budget.
                </label>
                <Button disabled={!agreed} onClick={validate}>
                  {saved.now ? "Validate & post on Facebook" : "Validate & schedule"}
                </Button>
              </>
            ) : (
              <p className="!text-left">An Owner or Editor approves the schedule.</p>
            )}
            <div aria-live="polite" className="schedule-checks">
              {checks.map(([name, passed]) => (
                <Row key={name} label={name}>
                  {passed ? "✓ Passed" : "Needs attention"}
                </Row>
              ))}
              {checks.some(([, passed]) => !passed) && (
                <>
                  <p>Update the flagged details before publishing.</p>
                  <Link href={`/campaigns/${campaign.id}/products?edit=content`} className="pub-link">
                    Edit creative →
                  </Link>
                </>
              )}
            </div>
            <p>Kept in this browser. Nothing is posted or spent until publishing is connected.</p>
          </section>
        </>
      )}
    </div>
  );
}

function Proof({ business, handle, ad, url, channels: shown, preferred, reviewHref, art }: { business: string; handle: string; ad: Props["ad"]; url: string; channels: Channel[]; preferred: Channel; reviewHref: string; art: ReactNode }) {
  const [picked, setPicked] = useState<Channel | null>(null);
  const platform = [picked, preferred].find((each): each is Channel => each !== null && shown.includes(each)) ?? shown[0];
  const instagram = platform === "Instagram";
  const name = instagram ? handle || business : business;
  const copy = (
    <p dir="auto" className="pub-copy">
      {[ad.caption, instagram ? ad.description : "", ad.hashtags].filter(Boolean).join("\n")}
    </p>
  );
  const foot = (
    <div className="pub-foot">
      <div dir="auto">
        <strong>{ad.headline}</strong>
        <p>{instagram ? "" : ad.description}</p>
      </div>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="pub-call">
          {ad.cta}
        </a>
      ) : (
        <span className="pub-call">{ad.cta}</span>
      )}
    </div>
  );
  return (
    <section aria-label="Ad preview" className="pub-card pub-proof">
      <div className="pub-top">
        <h2>Ad preview</h2>
        <Link href={reviewHref} className="pub-link">
          Review ad
        </Link>
      </div>
      {shown.length > 1 && (
        <div role="group" aria-label="Preview platform" className="pub-switch">
          {shown.map((each) => (
            <button key={each} type="button" className="pub-option" aria-pressed={each === platform} onClick={() => setPicked(each)}>
              {each}
            </button>
          ))}
        </div>
      )}
      <figure aria-label={`${platform} ad preview`} className="pub-feed">
        <div className="pub-brand">
          <b aria-hidden="true">{name.replace(/^@/, "").slice(0, 1).toUpperCase()}</b>
          <div>
            <strong>{name}</strong>
            <p>Sponsored · {platform}</p>
          </div>
        </div>
        {!instagram && copy}
        <div className="demo-art">{art}</div>
        {foot}
        {instagram && copy}
      </figure>
    </section>
  );
}
