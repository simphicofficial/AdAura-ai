"use client";

/* eslint-disable @next/next/no-img-element -- full-bleed art-directed slides; the files are pre-sized WebP */
import { StartLink } from "./session-links";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./icons";
import { lift } from "./show";

const slides = [
  { scene: "Street Light", src: "/landing/sneakers.webp", className: "cover shoes", alt: "Ivory leather sneakers on a sunlit stone plinth" },
  { scene: "City Carry", src: "/landing/satchel.webp", className: "cover bag", alt: "Man in a linen overshirt wearing a brown leather crossbody satchel" },
  { scene: "Saffron Hour", src: "/landing/saffron.webp", className: "cover", alt: "Woman wearing saffron chiffon with gold embroidery" },
];
const DURATION = 8500;
const MOTION = "(prefers-reduced-motion: no-preference)";

function subscribeMotion(notify: () => void) {
  const query = window.matchMedia(MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function Hero() {
  const motion = useSyncExternalStore(subscribeMotion, () => window.matchMedia(MOTION).matches, () => false);
  const [choice, setChoice] = useState<boolean | null>(null);
  const playing = choice ?? motion;
  const [current, setCurrent] = useState(0);
  const [visible, setVisible] = useState(false);
  const hero = useRef<HTMLElement>(null);
  const meter = useRef<HTMLElement>(null);
  const scene = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(0);

  useEffect(() => {
    let onScreen = false;
    const update = () => setVisible(onScreen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    observer.observe(hero.current!);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      if (last) elapsed.current += time - last;
      last = time;
      if (elapsed.current >= DURATION) {
        elapsed.current = 0;
        setCurrent((index) => (index + 1) % slides.length);
        lift(scene.current);
      }
      meter.current?.style.setProperty("--elapsed", String(elapsed.current / DURATION));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible]);

  function go(step: number) {
    const next = (current + step + slides.length) % slides.length;
    elapsed.current = 0;
    setChoice(false);
    setCurrent(next);
    meter.current?.style.setProperty("--elapsed", String((next + 1) / slides.length));
    lift(scene.current);
  }

  return (
    <section ref={hero} className={playing && visible ? "hero" : "hero paused"} aria-label="Featured fashion campaigns">
      {slides.map((slide, i) => (
        <img key={slide.scene} className={slide.className} src={slide.src} alt={slide.alt} aria-hidden={i !== current} fetchPriority={i === 0 ? "high" : "low"} />
      ))}
      <div className="wrap intro">
        <div className="eyebrow">AI ads for small &amp; midsize fashion businesses</div>
        <h1>
          <span>From product photo</span>{" "}
          <span>
            to <em>fashion campaign.</em>
          </span>
        </h1>
        <p>From sneakers and watches to clothing and jewelry, create product shots, write ad copy and plan campaigns in one place.</p>
        <div className="ctas">
          <StartLink className="btn">
            Start creating <Icon name="arrow" size={19} />
          </StartLink>
          <a className="btn secondary" href="#workflow">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M3 1L14 8 3 15Z" />
            </svg>
            See how it works
          </a>
        </div>
      </div>
      <div className="wrap reel">
        <div className="count">
          <span id="num">0{current + 1}</span>
          <i ref={meter} />
          0{slides.length}
          <button type="button" id="playback" aria-label={playing ? "Pause slideshow" : "Play slideshow"} onClick={() => setChoice(!playing)}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d={playing ? "M4 2h3v12H4zm5 0h3v12H9z" : "M3 1L14 8 3 15Z"} />
            </svg>
          </button>
        </div>
        <div className="switch">
          <span ref={scene} id="scene" aria-live={playing ? "off" : "polite"}>
            {slides[current].scene}
          </span>
          <button type="button" aria-label="Previous campaign" onClick={() => go(-1)}>
            <Icon name="arrow" size={19} />
          </button>
          <button type="button" aria-label="Next campaign" onClick={() => go(1)}>
            <Icon name="arrow" size={19} />
          </button>
        </div>
      </div>
    </section>
  );
}
