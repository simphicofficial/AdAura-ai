"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { categories, type Category } from "./categories";

/** Photo ideas for a product type. Fixed examples, not generated for the business. */
export function Inspiration({ initial, canCreate }: { initial: Category; canCreate: boolean }) {
  const [category, setCategory] = useState<Category>(initial);
  const art = categories[category];
  const ideas = [
    { name: art.idea, tip: art.tip, file: art.image, zoom: false },
    { name: "Studio edit", tip: `Use a clean backdrop and soft side light to show the shape of your ${art.noun}.`, file: `${art.image}-flat`, zoom: false },
    { name: "Close up", tip: "Crop tightly around one signature detail. Leave room for a short headline.", file: art.image, zoom: true },
  ];
  return (
    <section aria-labelledby="ideas-title" className="rounded-[22px] border border-border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ideas-title" className="text-xl font-semibold tracking-tight">
          Creative inspiration
        </h2>
        <select
          aria-label="Inspiration category"
          value={category}
          onChange={(event) => setCategory(event.target.value as Category)}
          className="rounded-full bg-seashell px-3 py-1.5 text-[0.8125rem] font-medium text-rusty-spice"
        >
          {Object.keys(categories).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <ul className="mt-4 grid gap-3 @lg:grid-cols-3">
        {ideas.map((idea) => (
          <li key={idea.name} className="group relative">
            <div className="relative aspect-[1.1] overflow-hidden rounded-xl">
              <Image src={`/landing/${idea.file}.webp`} alt="" fill sizes="(min-width: 768px) 20vw, 100vw" className={idea.zoom ? "scale-[2.2] object-cover grayscale" : "object-cover"} style={{ objectPosition: art.position }} />
            </div>
            <h3 className="mt-2.5 text-sm font-semibold group-hover:text-rusty-spice">
              {canCreate ? (
                <Link href="/campaigns/new" className="after:absolute after:inset-0">
                  {idea.name} ↗
                </Link>
              ) : (
                idea.name
              )}
            </h3>
            <p className="mt-1 text-[0.8125rem] leading-snug text-muted-foreground">{idea.tip}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
