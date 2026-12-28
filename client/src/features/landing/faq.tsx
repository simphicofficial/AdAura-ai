"use client";

import { useRef } from "react";
import { useShow } from "./show";

const questions = [
  ["What can I advertise with AdAura?", "AdAura is designed for independent sellers, boutiques and growing fashion brands. Create campaigns for menswear, womenswear, unisex clothing, footwear, bags, watches, jewelry, eyewear and other accessories."],
  ["Do I need a model for my ad?", "No. Try a close-up for a watch or a pair of earrings. For a bag, a photo of someone carrying it can help shoppers judge its size."],
  ["What kind of product photos should I use?", "Start with a clear flat lay or front view in even light. Keep the whole item in frame and include a close-up of details like stitching, clasps or stones. You can add up to five photos."],
  ["Can I use my own brand voice?", "Yes. Save your audience, tone, language and visual preferences in your brand profile. These settings guide each new campaign."],
  ["Does AdAura publish ads automatically?", "No. You review the creative and confirm the schedule before anything is published. Ads run in the Facebook Feed."],
  ["How do credits work?", "Drafting a plan and making pictures and text use credits, and you see the price before you go ahead. Reviewing and approving are free. Advertising spend is separate."],
];

export function Faq() {
  const items = useRef<(HTMLDetailsElement | null)[]>([]);
  useShow(({ question }) => {
    const item = question === undefined ? null : items.current[question];
    if (!item) return;
    item.open = true;
    requestAnimationFrame(() => item.scrollIntoView({ block: "center" }));
  });
  return (
    <div>
      {questions.map(([question, answer], i) => (
        <details key={question} ref={(node) => { items.current[i] = node; }}>
          <summary>{question}</summary>
          <p>{answer}</p>
        </details>
      ))}
    </div>
  );
}
