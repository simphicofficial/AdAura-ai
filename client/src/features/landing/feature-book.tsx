"use client";

/* eslint-disable @next/next/no-img-element -- small pre-sized WebP thumbnails */
import { StartLink } from "./session-links";
import { useRef, useState, type ReactNode } from "react";
import { useShow } from "./show";

const week = ["M", "T", "W", "T", "F", "S", "S"];

const features: { title: string; body: string; action: string; line: ReactNode; preview: ReactNode }[] = [
  {
    title: "Product photography",
    body: "Style a product shot with your choice of model, lighting and background.",
    action: "Open studio",
    line: (
      <>
        <path d="M29 69h44l14-22h65l14 22h45v112H29ZM42 59h19M29 91h42m99 0h41" />
        <circle cx="120" cy="124" r="48" />
        <circle cx="120" cy="124" r="36" />
        <path d="M98 118q3-14 19-17M188 24q0 21 20 21-20 0-20 20 0-20-20-20 20 0 20-21Z" />
      </>
    ),
    preview: (
      <span className="lb-shots">
        <img src="/landing/sneakers-flat.webp" alt="" loading="lazy" />
        <i>→</i>
        <img src="/landing/sneakers.webp" alt="" loading="lazy" />
      </span>
    ),
  },
  {
    title: "Ad copy",
    body: "Compare captions, refine the wording and add a call to action in your brand voice.",
    action: "Write copy",
    line: (
      <>
        <path d="M156 45H50v150h128v-58M70 154h35m-35 18h64M166 59l22 18m-67 48 6-27 60-63 22 21-62 63Z" />
        <text x="67" y="130" fill="currentColor" stroke="none" fontFamily="Georgia" fontSize="76" fontStyle="italic">
          A
        </text>
      </>
    ),
    preview: (
      <span className="lb-copy">
        <small>Facebook caption</small>
        <span>Made for the long way home.</span>
        <b>#CityWalk</b>
      </span>
    ),
  },
  {
    title: "Campaign strategy",
    body: "Turn your goal and budget into a launch plan with dates for each phase.",
    action: "View plan",
    line: (
      <>
        <circle cx="110" cy="126" r="78" />
        <circle cx="110" cy="126" r="54" />
        <circle cx="110" cy="126" r="30" />
        <path d="M110 126l88-88m-35 35 5-32 32-22-3 21 22 1-24 30Z" />
      </>
    ),
    preview: (
      <>
        <small>Campaign · 18 days</small>
        {["Launch", "Details", "Sales"].map((phase, i) => (
          <span key={phase} className="lb-phase" style={{ "--j": i } as React.CSSProperties}>
            {phase}
            <i />
          </span>
        ))}
      </>
    ),
  },
  {
    title: "AI review",
    body: "Check the visual and copy together. See your score and suggestions before approval.",
    action: "Review ad",
    line: (
      <>
        <circle cx="120" cy="120" r="84" strokeDasharray="4 9" />
        <path d="M75 121l30 28 61-66" />
        <circle cx="120" cy="120" r="67" />
      </>
    ),
    preview: (
      <span className="lb-rating">
        <b>92</b>
        <span>
          <small>Sample score</small>✓ Clear message
          <br />✓ Strong contrast
        </span>
      </span>
    ),
  },
  {
    title: "Smart calendar",
    body: "Plan around key occasions and move posts to new dates as your schedule changes.",
    action: "Open calendar",
    line: (
      <>
        <rect x="38" y="52" width="164" height="140" rx="15" />
        <path d="M38 88h164M78 35v32m84-32v32" />
        {Array.from({ length: 12 }, (_, j) => (
          <circle key={j} cx={66 + (j % 4) * 36} cy={113 + Math.floor(j / 4) * 28} r={j === 6 ? 9 : 3} fill="currentColor" />
        ))}
      </>
    ),
    preview: (
      <>
        <small>December · Post schedule</small>
        <span className="lb-week">
          {week.map((day, i) => (
            <span key={i}>
              {day}
              <b>{14 + i}</b>
            </span>
          ))}
        </span>
      </>
    ),
  },
  {
    title: "Performance",
    body: "Compare clicks, conversions and spend to see which ads bring shoppers to your store.",
    action: "Explore results",
    line: (
      <>
        <path d="M34 46v144h177M54 131l43-42 35 15 65-62m-37 0h37v36" />
        {[18, 41, 31, 54, 78].map((height, j) => (
          <path key={j} d={`M${65 + j * 30} 171v-${height}`} />
        ))}
      </>
    ),
    preview: (
      <>
        <small>Sample clicks · 7 days</small>
        <b className="lb-total">1,001</b>
        <svg viewBox="0 0 300 48">
          <path d="M1 41Q36 13 64 31T124 26T180 18T239 13L299 2" fill="none" stroke="#f2500f" strokeWidth="3" />
        </svg>
      </>
    ),
  },
];

/** The "Product previews" layout: one wide panel open, the others as spines. */
export function FeatureBook() {
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  useShow(({ panel }) => panel !== undefined && setActive(panel));

  function select(index: number) {
    setActive(index);
    if (!window.matchMedia("(max-width: 900px)").matches) return;
    const panel = buttons.current[index]?.parentElement;
    const box = panel?.getBoundingClientRect();
    if (box && (box.top < 76 || box.bottom > window.innerHeight)) panel!.scrollIntoView({ block: "start" });
  }

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + features.length) % features.length;
    select(next);
    buttons.current[next]?.focus();
  }

  return (
    <div className="eco-book">
      {features.map((feature, i) => (
        <article
          key={feature.title}
          className="eco-panel"
          data-active={i === active}
          onPointerMove={(event) => {
            // Only follow deliberate pointer movement, not panels sliding under a stationary cursor.
            if (i !== active && event.pointerType === "mouse" && window.matchMedia("(min-width: 901px)").matches) {
              setActive(i);
            }
          }}
        >
          <button ref={(node) => { buttons.current[i] = node; }} type="button" aria-expanded={i === active} aria-controls={`eco-detail-${i}`} onClick={() => select(i)} onKeyDown={(event) => onKeyDown(event, i)}>
            <span className="eco-count" aria-hidden="true">
              0{i + 1}
            </span>
            <svg className="lb-line" aria-hidden="true" viewBox="0 0 240 240" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" fill="none">
              {feature.line}
            </svg>
            <span className="lb-mini" aria-hidden="true">
              {feature.preview}
            </span>
            <strong>{feature.title}</strong>
          </button>
          <div className="eco-description" id={`eco-detail-${i}`} hidden={i !== active}>
            <p>{feature.body}</p>
            <StartLink>
              {feature.action} <span aria-hidden="true">↗</span>
            </StartLink>
          </div>
        </article>
      ))}
    </div>
  );
}
