"use client";

import { useEffect } from "react";
import { lift } from "./show";

/** Lifts headings and gallery pairs into place the first time they scroll into view. */
export function Reveal() {
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          if (target.getBoundingClientRect().top < 0) continue;
          const pair = target.matches(".edits article");
          if (pair) target.parentElement?.classList.add("in-view");
          lift(target, pair ? [...target.parentElement!.children].indexOf(target) * 95 : 0);
        }
      },
      { threshold: 0.18 },
    );
    document.querySelectorAll(".landing :is(.campaigns h2, .edits article, .questions h2, .end h2)").forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
  return null;
}
