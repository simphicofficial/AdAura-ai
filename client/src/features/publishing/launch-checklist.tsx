"use client";

import Link from "next/link";
import { useRef } from "react";
import type { ScheduleLocal } from "@/features/campaigns/campaign-local";
import { sum } from "./planner";

/**
 * What to look at before launch, in the look of the prototype's score card. It counts checks and gives no score:
 * an ad has one quality score, the 1 to 10 of its AI review (FR-073). Runs in the browser only.
 */

export type ChecklistInput = {
  campaignId: string;
  objective: string;
  product: string;
  audience: string;
  approved: boolean;
  picture: { width: number; height: number } | null;
  copy: { headline: string; caption: string; description: string; hashtags: string; cta: string };
  url: string;
  schedule: ScheduleLocal;
  notes: Record<"competitor" | "focus" | "difference" | "trend", string>;
};

type Check = [passed: boolean, name: string, tip: string, target: string];
type Area = { name: string; checks: Check[]; missing?: string };

const COMMON = new Set(["the", "and", "our", "for", "with", "from", "your", "this", "are", "that", "you"]);
const words = (value: string) => new Set((value.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter((word) => word.length >= 3 && !COMMON.has(word)));

/** A target that starts with "#" is a part of this page; any other is a screen. */
function areasOf({ campaignId, objective, product, audience, approved, picture, copy, url, schedule, notes }: ChecklistInput): Area[] {
  const base = `/campaigns/${campaignId}`;
  const content = `${base}/products?edit=content`;
  const text = [copy.headline, copy.caption, copy.description, copy.hashtags].filter(Boolean).join(" ");
  const written = words(text);
  const { posts } = schedule;
  const planned = posts.filter((post) => !post.now);
  const ratio = picture ? picture.width / picture.height : 0;
  const rival = words(notes.focus);
  const distinct = [...words(notes.difference)].filter((word) => !rival.has(word));
  const compared = Boolean(notes.competitor.trim() && rival.size);
  const topic = [...words(notes.trend)];
  const used = topic.filter((word) => written.has(word) || copy.hashtags.toLowerCase().includes(word));
  return [
    {
      name: "Strategy & audience",
      checks: [
        [Boolean(objective && product), "Product and objective", "Complete the product and objective in your brief.", base],
        [Boolean(audience.trim()) && !/^(broad audience|everyone|all)$/i.test(audience.trim()), "Defined audience", "Narrow the audience by occasion, customer needs or buying habits.", base],
        [approved, "Creative approval", "Review and approve the selected ad.", `${base}/review`],
      ],
    },
    {
      name: "Image & copy",
      checks: [
        [Boolean(picture && picture.width >= 600 && picture.height >= 600 && ratio >= 0.8 && ratio <= 1.92), "Image dimensions", "Choose an image at least 600 px on both sides with a feed-friendly crop.", `${base}/products`],
        [copy.headline.trim().length > 0 && copy.headline.length <= 40, "Headline length", "Use a headline of 1–40 characters.", content],
        [copy.caption.trim().length > 0, "Caption", "Write a caption for the ad.", content],
        [Boolean(copy.cta && url), "CTA and destination", "Add a call to action and a product link so shoppers can take the next step.", content],
      ],
    },
    {
      name: "Budget & delivery",
      checks: [
        [posts.length > 0 && posts.every((post) => post.amount > 0) && sum(posts) === schedule.total, "Budget reconciles", "Regenerate your plan to distribute the full budget across posts.", "#publish-1"],
        [new Set(planned.map((post) => post.date)).size === planned.length, "Spacing", "Move same-day posts to separate days.", "#calendar-title"],
        [schedule.frequency <= 5, "Posting frequency", "Try five or fewer posts per week to test a lighter cadence.", "#publish-2"],
      ],
    },
    {
      name: "Competitive positioning",
      missing: "Add a competitor and their main message to compare your wording.",
      checks: compared
        ? [
            [distinct.length > 0, "Distinct product terms", `Add a specific feature that differs from ${notes.competitor.trim()}’s message.`, "#score-inputs"],
            [distinct.some((word) => written.has(word)), "Differentiator in the ad", "Highlight your distinct product detail in the headline or caption.", distinct.length ? content : "#score-inputs"],
          ]
        : [],
    },
    {
      name: "Trend relevance",
      missing: "Add a relevant trend or occasion to check the copy against it.",
      checks: topic.length ? [[used.length >= Math.ceil(topic.length / 2), "At least half of the topic terms appear", `Connect the copy or hashtags to “${notes.trend.trim()}” if relevant to your product.`, content]] : [],
    },
  ];
}

const done = (checks: Check[]) => checks.filter(([passed]) => passed).length;

const inputs = [
  { key: "competitor", label: "Competitor", placeholder: "Brand or website" },
  { key: "focus", label: "Their main message", placeholder: "For example, low prices" },
  { key: "difference", label: "Your differentiator", placeholder: "For example, hand stitching" },
  { key: "trend", label: "Relevant trend or occasion", placeholder: "For example, winter weddings" },
] as const;

export function LaunchChecklist({ input, onNote }: { input: ChecklistInput; onNote: (key: string, value: string) => void }) {
  const research = useRef<HTMLDetailsElement>(null);
  const areas = areasOf(input);
  const all = areas.flatMap((area) => area.checks);
  const ready = done(all);
  const [positioning, trend] = areas.slice(3);
  const absent = [!positioning.checks.length && "competitor notes", !trend.checks.length && "a trend or occasion"].filter(Boolean).join(" and ");
  const tips = all.filter(([passed]) => !passed).map(([, , tip, target]) => ({ tip, target }));
  if (absent) tips.push({ tip: `Add ${absent} for a fuller check.`, target: "#score-inputs" });

  function show(target: string) {
    if (target === "#score-inputs") research.current!.open = true;
    document.getElementById(target.slice(1))?.scrollIntoView({ block: "center" });
  }

  return (
    <section aria-labelledby="score-title" className="pub-card score-panel">
      <div className="pub-top">
        <h2 id="score-title">Launch checklist</h2>
        <small>Recommendations</small>
      </div>
      <div className="score-columns">
        <div>
          <div className="score-overview">
            <div className="score-ring" style={{ "--score": `${Math.round((100 * ready) / all.length)}%` } as React.CSSProperties}>
              <div>
                <strong>{ready}</strong>
                <p>of {all.length} done</p>
              </div>
            </div>
            <div role="status" className="score-status">
              <strong>{ready === all.length ? "Everything checked" : all.length - ready <= 2 ? "Almost ready" : "Needs attention"}</strong>
              <p>
                {ready} of {all.length} checks done · {areas.filter((area) => area.checks.length).length} of 5 areas checked
              </p>
            </div>
          </div>
          <div className="score-metrics">
            {areas.map(({ name, checks, missing }) => (
              <details key={name}>
                <summary>
                  <span>{name}</span>
                  <strong>{checks.length ? `${done(checks)} / ${checks.length}` : "Not checked"}</strong>
                  <div className="score-track">
                    <i style={{ width: `${checks.length ? (done(checks) / checks.length) * 100 : 0}%` }} />
                  </div>
                </summary>
                {checks.length ? (
                  checks.map(([passed, check]) => (
                    <div key={check} className="score-fact">
                      <p>{check}</p>
                      <span>{passed ? "✓ Done" : "To do"}</span>
                    </div>
                  ))
                ) : (
                  <p>{missing}</p>
                )}
              </details>
            ))}
          </div>
        </div>
        <div className="score-right">
          <h3>Suggested improvements</h3>
          <div className="score-actions">
            {!tips.length && <p>All checks are done. Review your creative and schedule before approval.</p>}
            {tips.map(({ tip, target }) => (
              <div key={tip} className="score-tip">
                <strong>{tip}</strong>
                {target.startsWith("#") ? (
                  <button type="button" className="pub-link" onClick={() => show(target)}>
                    {target === "#score-inputs" ? "Edit inputs →" : "Adjust settings →"}
                  </button>
                ) : (
                  <Link href={target} className="pub-link">
                    {target.endsWith("content") ? "Edit content →" : target.endsWith("products") ? "Edit image →" : "Review details →"}
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <details ref={research} id="score-inputs" className="score-reference">
        <summary>Competitor &amp; trend inputs</summary>
        <p>Use observations from your own research. Only the text you enter is compared. These notes stay with this campaign, in this browser.</p>
        <div className="score-inputs">
          {inputs.map(({ key, label, placeholder }) => (
            <label key={key} className="pub-field">
              {label}
              <input name={key} value={input.notes[key]} placeholder={placeholder} maxLength={160} onChange={(event) => onNote(key, event.target.value)} />
            </label>
          ))}
        </div>
      </details>
      <p>Checks in your browser only. No live market data or performance forecast. Areas without your notes are left out.</p>
    </section>
  );
}
