"use client";

import Link from "next/link";
import { useRef } from "react";
import type { ScheduleLocal } from "@/features/campaigns/campaign-local";
import { sum, validHandle } from "./planner";

/** The prototype's readiness rubric (campaign-score.js). Checks in the browser only: no market data and no forecast. */

export type ScoreInput = {
  campaignId: string;
  objective: string;
  product: string;
  audience: string;
  approved: boolean;
  picture: { width: number; height: number } | null;
  copy: { headline: string; caption: string; description: string; hashtags: string; cta: string };
  url: string;
  schedule: ScheduleLocal;
  handle: string;
  notes: Record<"competitor" | "focus" | "difference" | "trend", string>;
};

type Test = [points: number, passed: boolean, reason: string, tip: string, target: string];
type Area = { name: string; tests: Test[]; missing?: string };

const COMMON = new Set(["the", "and", "our", "for", "with", "from", "your", "this", "are", "that", "you"]);
const words = (value: string) => new Set((value.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter((word) => word.length >= 3 && !COMMON.has(word)));

/** A target that starts with "#" is a part of this page; any other is a screen. */
function areasOf({ campaignId, objective, product, audience, approved, picture, copy, url, schedule, handle, notes }: ScoreInput): Area[] {
  const base = `/campaigns/${campaignId}`;
  const content = `${base}/products?edit=content`;
  const text = [copy.headline, copy.caption, copy.description, copy.hashtags].filter(Boolean).join(" ");
  const written = words(text);
  const instagram = schedule.channels.includes("Instagram");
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
      tests: [
        [5, Boolean(objective && product), "Product and objective", "Complete the product and objective in your brief.", base],
        [10, Boolean(audience.trim()) && !/^(broad audience|everyone|all)$/i.test(audience.trim()), "Defined audience", "Narrow the audience by occasion, customer needs or buying habits.", base],
        [5, approved, "Creative approval", "Review and approve the selected ad.", `${base}/review`],
      ],
    },
    {
      name: "Image & copy",
      tests: [
        [8, Boolean(picture && picture.width >= 600 && picture.height >= 600 && ratio >= 0.8 && ratio <= 1.92), "Image dimensions", "Choose an image at least 600 px on both sides with a feed-friendly crop.", `${base}/products`],
        [5, copy.headline.trim().length > 0 && copy.headline.length <= 40, "Headline length", "Use a headline of 1–40 characters.", content],
        [5, copy.caption.trim().length > 0 && (!instagram || text.length <= 2200), "Caption length", "Check the caption and shorten the Instagram text to fit 2,200 characters.", content],
        [7, Boolean(copy.cta && url), "CTA and destination", "Add a call to action and a product link so shoppers can take the next step.", content],
      ],
    },
    {
      name: "Budget & delivery",
      tests: [
        [8, !instagram || validHandle(handle), "Account details", "Check the selected Meta account and Instagram handle.", "#publish-3"],
        [7, posts.length > 0 && posts.every((post) => post.amount > 0) && sum(posts) === schedule.total, "Budget reconciles", "Regenerate your plan to distribute the full budget across posts.", "#publish-1"],
        [5, new Set(planned.map((post) => post.platform + post.date)).size === planned.length, "Spacing by platform", "Move same-day posts on the same platform to separate days.", "#calendar-title"],
        [5, schedule.frequency <= 5, "Posting frequency", "Try five or fewer posts per week per platform to test a lighter cadence.", "#publish-2"],
      ],
    },
    {
      name: "Competitive positioning",
      missing: "Add a competitor and their main message to compare your wording.",
      tests: compared
        ? [
            [6, distinct.length > 0, "Distinct product terms", `Add a specific feature that differs from ${notes.competitor.trim()}’s message.`, "#score-inputs"],
            [9, distinct.some((word) => written.has(word)), "Differentiator in the ad", "Highlight your distinct product detail in the headline or caption.", distinct.length ? content : "#score-inputs"],
          ]
        : [],
    },
    {
      name: "Trend relevance",
      missing: "Add a relevant trend or occasion to check the copy against it.",
      tests: topic.length ? [[15, used.length >= Math.ceil(topic.length / 2), "At least half of the topic terms appear", `Connect the copy or hashtags to “${notes.trend.trim()}” if relevant to your product.`, content]] : [],
    },
  ];
}

const points = (tests: Test[], passedOnly = false) => tests.reduce((total, [worth, passed]) => total + (passedOnly && !passed ? 0 : worth), 0);

const inputs = [
  { key: "competitor", label: "Competitor", placeholder: "Brand or website" },
  { key: "focus", label: "Their main message", placeholder: "For example, low prices" },
  { key: "difference", label: "Your differentiator", placeholder: "For example, hand stitching" },
  { key: "trend", label: "Relevant trend or occasion", placeholder: "For example, winter weddings" },
] as const;

export function CampaignScore({ input, onNote }: { input: ScoreInput; onNote: (key: string, value: string) => void }) {
  const research = useRef<HTMLDetailsElement>(null);
  const areas = areasOf(input);
  const available = areas.reduce((total, area) => total + points(area.tests), 0);
  const earned = areas.reduce((total, area) => total + points(area.tests, true), 0);
  const score = Math.round((100 * earned) / available);
  const [positioning, trend] = areas.slice(3);
  const absent = [!positioning.tests.length && "competitor notes", !trend.tests.length && "a trend or occasion"].filter(Boolean).join(" and ");
  const tips = areas
    .flatMap((area) => area.tests)
    .filter(([, passed]) => !passed)
    .sort((a, b) => b[0] - a[0])
    .map(([, , , tip, target]) => ({ tip, target }));
  if (absent) tips.push({ tip: `Add ${absent} for a fuller assessment.`, target: "#score-inputs" });

  function show(target: string) {
    if (target === "#score-inputs") research.current!.open = true;
    document.getElementById(target.slice(1))?.scrollIntoView({ block: "center" });
  }

  return (
    <section aria-labelledby="score-title" className="pub-card score-panel">
      <div className="pub-top">
        <h2 id="score-title">Campaign score</h2>
        <small>Recommendations</small>
      </div>
      <div className="score-columns">
        <div>
          <div className="score-overview">
            <div className="score-ring" style={{ "--score": `${score}%` } as React.CSSProperties}>
              <div>
                <strong>{score}</strong>
                <p>out of 100</p>
              </div>
            </div>
            <div role="status" className="score-status">
              <strong>{score >= 90 ? "Strong foundation" : score >= 70 ? "Room to improve" : "Needs attention"}</strong>
              <p>
                {earned} of {available} available points · {areas.filter((area) => area.tests.length).length} of 5 areas scored
              </p>
            </div>
          </div>
          <div className="score-metrics">
            {areas.map(({ name, tests, missing }) => (
              <details key={name}>
                <summary>
                  <span>{name}</span>
                  <strong>{tests.length ? `${points(tests, true)} / ${points(tests)}` : "Not scored"}</strong>
                  <div className="score-track">
                    <i style={{ width: `${tests.length ? (points(tests, true) / points(tests)) * 100 : 0}%` }} />
                  </div>
                </summary>
                {tests.length ? (
                  tests.map(([worth, passed, reason]) => (
                    <div key={reason} className="score-fact">
                      <p>{reason}</p>
                      <span>
                        {passed ? worth : 0} / {worth}
                      </span>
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
            {!tips.length && <p>All assessed checks passed. Review your creative and schedule before approval.</p>}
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
      <p>Checks in your browser only. No live market data or performance forecast. Missing market inputs are excluded from the score.</p>
    </section>
  );
}
