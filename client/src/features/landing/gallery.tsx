"use client";

/* eslint-disable @next/next/no-img-element -- pre-sized WebP gallery pairs */
import { useRef, useState } from "react";
import { lift, useShow } from "./show";

const looks = [
  {
    name: "City Carry",
    kind: "Menswear · Bags",
    flat: { src: "/landing/satchel-flat.webp", alt: "Chestnut leather satchel on an ivory background" },
    shot: { src: "/landing/satchel.webp", alt: "Man styling a crossbody bag with a linen overshirt" },
  },
  {
    name: "Street Light",
    kind: "Footwear · Still life",
    flat: { src: "/landing/sneakers-flat.webp", alt: "Ivory sneakers on an ivory background" },
    shot: { src: "/landing/sneakers.webp", alt: "Low-top sneakers in warm architectural light" },
  },
  {
    name: "Saffron Hour",
    kind: "Womenswear · Bridal",
    flat: { src: "/landing/saffron-flat.webp", alt: "Embroidered orange kurta on an ivory background" },
    shot: { src: "/landing/saffron.webp", alt: "Woman wearing an embroidered kurta in golden light" },
  },
];

/** Product photo beside finished ad, with a full-size viewer. */
export function Gallery() {
  const [selected, setSelected] = useState(0);
  const viewer = useRef<HTMLDialogElement>(null);
  const large = useRef<HTMLImageElement>(null);
  const view = (index: number) => {
    setSelected((index + looks.length) % looks.length);
    lift(large.current);
  };
  const open = (index: number) => {
    view(index);
    viewer.current?.showModal();
  };
  useShow(({ look }) => look !== undefined && open(look));
  const look = looks[selected];

  return (
    <>
      <div className="edits">
        {looks.map((each, i) => (
          <article key={each.name}>
            <div className="garment">
              <img loading="lazy" src={each.flat.src} alt={each.flat.alt} />
            </div>
            <div className="thread" aria-hidden="true" />
            <button type="button" className="expand" aria-label={`View ${each.name}`} onClick={() => open(i)}>
              <img loading="lazy" src={each.shot.src} alt={each.shot.alt} />
              <span aria-hidden="true">↗</span>
            </button>
            <h3>{each.name}</h3>
            <span>{each.kind}</span>
          </article>
        ))}
      </div>
      <dialog
        ref={viewer}
        id="viewer"
        aria-labelledby="caption"
        onClick={(event) => event.target === viewer.current && viewer.current?.close()}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") view(selected + 1);
          if (event.key === "ArrowLeft") view(selected - 1);
        }}
      >
        <button type="button" className="close" aria-label="Close image" onClick={() => viewer.current?.close()}>
          ×
        </button>
        <img ref={large} src={look.shot.src} alt={look.shot.alt} loading="lazy" />
        <div>
          <h3 id="caption" aria-live="polite">
            {look.name}
          </h3>
          <button type="button" aria-label="Previous image" onClick={() => view(selected - 1)}>
            ←
          </button>
          <button type="button" aria-label="Next image" onClick={() => view(selected + 1)}>
            →
          </button>
        </div>
      </dialog>
    </>
  );
}
