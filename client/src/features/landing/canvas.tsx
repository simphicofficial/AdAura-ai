"use client";

/* eslint-disable @next/next/no-img-element -- pre-sized WebP artwork inside the canvas cards */
import { useEffect, useRef, useState, type ReactNode } from "react";

const stages: { name: string; className: string; note: string; icon: string; body: ReactNode }[] = [
  {
    name: "Product",
    className: "product-shot",
    note: "Start with a flat lay that shows the cut, colour and embroidery.",
    icon: "M8 4 3 7l2 5 3-1v9h8v-9l3 1 2-5-5-3a4 4 0 0 1-8 0Z",
    body: <img src="/landing/saffron-flat.webp" alt="Gold-embroidered bridal dress laid flat" loading="lazy" />,
  },
  {
    name: "Model & scene",
    className: "model-shot",
    note: "Choose a model and warm courtyard light to bring out the gold thread.",
    icon: "M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4m0 6v4a1 1 0 0 1-1 1h-4m-6 0H5a1 1 0 0 1-1-1v-4M9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0m-2 7q5-7 10 0",
    body: <img src="/landing/saffron.webp" alt="Model wearing the bridal dress in a sunlit courtyard" loading="lazy" />,
  },
  {
    name: "Ad copy",
    className: "ad-words",
    note: "Write a headline and caption that highlight the craftsmanship and the occasion.",
    icon: "M5 15 16 4q1-1 2 0l2 2q1 1 0 2L9 19l-5 1zM14 6l4 4M13 20h7",
    body: (
      <>
        <strong>Golden hour.</strong>
        <span>Hand-finished details for your wedding season.</span>
        <span className="canvas-tag">#NoorBridal</span>
      </>
    ),
  },
  {
    name: "AI review",
    className: "ad-score",
    note: "Sample recommendation · Keep the headline clear of the embroidery.",
    icon: "M10 4q1 8 8 9-7 1-8 8-1-7-8-8 7-1 8-9ZM19 2v6m-3-3h6",
    body: (
      <>
        <span className="canvas-rating">
          <strong>
            92<small> / 100</small>
          </strong>
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <circle cx="24" cy="24" r="20" />
            <circle cx="24" cy="24" r="20" pathLength="100" />
            <path d="m16 24 5 5 11-11" />
          </svg>
        </span>
        <span className="canvas-checks">Clear focal point</span>
        <span className="canvas-checks">Strong contrast</span>
      </>
    ),
  },
  {
    name: "Facebook",
    className: "final-post",
    note: "Check the image, caption and shopping link together before approving your post.",
    icon: "M15 3h-2q-4 0-4 4v3H6v4h3v7h4v-7h3l1-4h-4V8q0-1 1-1h3V3Z",
    body: (
      <>
        <span className="canvas-creative">
          <img src="/landing/saffron.webp" alt="Finished bridal campaign photograph" loading="lazy" />
          <span className="canvas-headline">
            <small>Noor Bridal</small>Golden hour.
          </span>
        </span>
        <span className="canvas-caption">Hand-finished details for your wedding season.</span>
        <span className="canvas-shop">
          Shop the edit{" "}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 19 19 5M6 5h13v13" />
          </svg>
        </span>
      </>
    ),
  },
];

/** Five stages of a sample campaign, joined by lines measured from where the cards really are. */
export function CampaignCanvas() {
  const [selected, setSelected] = useState(0);
  const board = useRef<HTMLDivElement>(null);
  const lines = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<{ lines: string[]; dots: [number, number][] }>({ lines: [], dots: [] });

  useEffect(() => {
    const element = board.current!;
    const cards = [...element.querySelectorAll("button")];
    const connect = () => {
      const frame = lines.current!.getBoundingClientRect();
      const boxes = cards.map((card) => card.getBoundingClientRect());
      const next: { lines: string[]; dots: [number, number][] } = { lines: [], dots: [] };
      const link = (from: number, to: number, vertical = false, offset = 0.5) => {
        const a = boxes[from];
        const b = boxes[to];
        const x = (vertical ? a.left + a.width / 2 : a.right) - frame.left;
        const y = (vertical ? a.bottom : a.top + a.height / 2) - frame.top;
        const endX = (vertical ? b.left + b.width * offset : b.left) - frame.left;
        const endY = (vertical ? b.top : b.top + b.height / 2) - frame.top;
        const midX = (x + endX) / 2;
        const midY = (y + endY) / 2;
        const controls = vertical ? `${x} ${midY} ${endX} ${midY}` : `${midX} ${y} ${midX} ${endY}`;
        next.lines.push(`M${x} ${y} C${controls} ${endX} ${endY}`);
        if (Math.abs(endX - x) > 26 || Math.abs(endY - y) > 26) next.dots.push([endX - (vertical ? 0 : 4), endY - (vertical ? 4 : 0)]);
      };
      link(0, 1);
      if (boxes[2].left < boxes[1].left) {
        link(0, 2, true);
        link(1, 3, true);
        link(2, 4, true, 0.25);
        link(3, 4, true, 0.75);
      } else {
        link(1, 2);
        link(1, 3);
        link(2, 4);
        link(3, 4);
      }
      setPaths(next);
    };
    const observer = new ResizeObserver(connect);
    for (const target of [element, ...cards]) observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={board} className="canvas-board" role="group" aria-label="Explore the five stages of a sample campaign">
        <svg ref={lines} className="canvas-lines" aria-hidden="true">
          {paths.lines.map((d, i) => (
            <path key={i} d={d} />
          ))}
          {paths.dots.map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="3" />
          ))}
        </svg>
        {stages.map((stage, i) => (
          <button key={stage.name} type="button" className={`canvas-card ${stage.className}`} aria-pressed={i === selected} onClick={() => setSelected(i)}>
            <span className="canvas-label">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={stage.icon} />
              </svg>
              <b>{stage.name}</b>
              <small>0{i + 1}</small>
            </span>
            {stage.body}
          </button>
        ))}
      </div>
      <div className="canvas-detail" aria-live="polite" aria-atomic="true">
        <b>{stages[selected].name}</b>
        <span>{stages[selected].note}</span>
      </div>
    </>
  );
}
