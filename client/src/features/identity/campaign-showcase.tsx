"use client";

/* eslint-disable @next/next/no-img-element -- pre-sized WebP artwork shared with the landing page */
import { useState } from "react";

const slides = [
  { name: "Footwear", src: "/landing/sneakers.webp", alt: "Ivory sneakers on a stone plinth", title: "Follow every click", copy: "Track reach and clicks from your first day of sales." },
  { name: "Leather accessories", src: "/landing/satchel.webp", position: "83% center", alt: "Man wearing a leather crossbody bag", title: "Show the fit", copy: "Help shoppers see how a bag sits on the shoulder." },
  { name: "Bridal fashion", src: "/landing/saffron.webp", position: "81% center", alt: "Embroidered saffron outfit", title: "Tell your story", copy: "Write ads in English, Urdu or Roman Urdu." },
];

/** The picture column of the account screens (prototype pages/sign-in.html). */
const romanSlides = [
  ["Har click par nazar", "Pehle din se apni campaign ki reach aur clicks dekhein."],
  ["Andaaz dikhayein", "Dikhayein ke kandhay par bag kaisa lagta hai."],
  ["Apni kahani sunayein", "English, Urdu ya Roman Urdu mein ad likhein."],
];

export function CampaignShowcase({ urdu = false }: { urdu?: boolean }) {
  const [active, setActive] = useState(0);
  const slide = slides[active];
  return (
    <aside aria-label="Campaign showcase">
      <img key={slide.src} className="account-photo" src={slide.src} alt={slide.alt} style={{ objectPosition: slide.position }} />
      {active === 0 ? (
        <div className="account-report">
          <span>
            <i aria-hidden="true" />
            {urdu ? "Campaign ka jaiza" : "Campaign overview"}
          </span>
          <small>{urdu ? "Pichlay 7 din" : "Last 7 days"}</small>
          <div>
            <small>Reach</small>
            <strong>30,470</strong>
          </div>
          <div>
            <small>Link clicks</small>
            <strong>1,001</strong>
          </div>
          <svg viewBox="0 0 128 46" aria-hidden="true">
            <defs>
              <linearGradient id="reach-area" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--crimson-carrot)" stopOpacity=".45" />
                <stop offset="1" stopColor="var(--crimson-carrot)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path fill="url(#reach-area)" d="M1 36Q12 35 20 26T40 24T60 19T80 14T102 12L124 4V46H1Z" />
            <path className="line" d="M1 36Q12 35 20 26T40 24T60 19T80 14T102 12L124 4" />
            <circle cx="124" cy="4" r="3" />
          </svg>
        </div>
      ) : (
        <div />
      )}
      <div className="account-story">
        <div role="group" aria-label="Campaign examples">
          {slides.map((each, i) => (
            <button key={each.name} type="button" aria-label={each.name} aria-pressed={i === active} onClick={() => setActive(i)} />
          ))}
        </div>
        <div aria-live="polite">
          <h2>{urdu ? romanSlides[active][0] : slide.title}</h2>
          <p>{urdu ? romanSlides[active][1] : slide.copy}</p>
        </div>
      </div>
    </aside>
  );
}
