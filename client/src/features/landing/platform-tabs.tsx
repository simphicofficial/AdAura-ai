"use client";

import { StartLink } from "./session-links";
import { Tabs } from "radix-ui";
import { useState } from "react";
import { useShow } from "./show";

const tabs = [
  { id: "performance", label: "Dashboard", shot: "performance", alt: "Performance dashboard and campaign trends", caption: "Track spend, clicks and cost per click across your campaigns." },
  { id: "ads", label: "Ad creation", shot: "product", alt: "Photos and ads studio with product photos and model selection", caption: "Pair product or lifestyle photos with copy in your brand voice." },
  { id: "brand", label: "Audience", shot: "brand", alt: "Brand profile with target audience and market fields", caption: "Define who you want to reach and where they shop." },
  { id: "publish", label: "Scheduling", shot: "publish", alt: "Campaign budget, start date and end date for scheduling posts", caption: "Set your budget and a date for each ad." },
] as const;

export function PlatformTabs() {
  const [tab, setTab] = useState<string>("performance");
  useShow((detail) => detail.tab && setTab(detail.tab));
  return (
    <Tabs.Root value={tab} onValueChange={setTab}>
      <Tabs.List
        className="platform-tabs"
        aria-label="Explore AdAura"
        onPointerDownCapture={(event) => event.currentTarget.setAttribute("data-pointer", "")}
        onKeyDownCapture={(event) => event.currentTarget.removeAttribute("data-pointer")}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.removeAttribute("data-pointer");
        }}
      >
        {tabs.map((each) => (
          <Tabs.Trigger key={each.id} value={each.id}>
            {each.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((each) => (
        <Tabs.Content key={each.id} value={each.id} className="platform-panel">
          <StartLink aria-label={`Get started with ${each.label}`}>
            <div className="platform-frame">
              <picture>
                <source media="(max-width:600px)" srcSet={`/landing/tour/mobile/${each.shot}.webp`} />
                <img loading="lazy" src={`/landing/tour/${each.shot}.webp`} alt={each.alt} />
              </picture>
            </div>
            <div className="platform-caption">
              <span>{each.caption}</span>
              <strong>Get started ↗</strong>
            </div>
          </StartLink>
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
