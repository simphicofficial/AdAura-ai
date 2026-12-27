"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { TwinLoader } from "@/components/brand/twin-loader";

const voices = ["Elegant & warm", "Confident & expressive", "Minimal & understated"];
const captions: Record<string, string[]> = {
  english: ["A little something new for your everyday style.", "Make the new collection yours.", "New arrivals. Everyday essentials."],
  roman_urdu: ["Aap ke roz ke andaaz ke liye kuch naya.", "Nayi collection, apna andaaz dikhaayein.", "Naya andaaz. Har din."],
  urdu: ["آپ کے روزمرہ انداز کے لیے کچھ نیا۔", "نئی کلیکشن سے اپنا انداز دکھائیں۔", "نیا انداز۔ ہر دن۔"],
};
export const htmlLang: Record<string, string> = { english: "en", roman_urdu: "ur-Latn", urdu: "ur" };

/** The sample line for a language and voice, if both are ones we have an example of. */
export function captionFor(language: string, voice: string): string | undefined {
  return captions[language]?.[voices.indexOf(voice)];
}

/** A sample line in the chosen language and voice. A fixed example, not generated for the business. */
export function CaptionExample({ language, voice }: { language: string; voice: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState({ language, voice });

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => {
      const data = new FormData(form);
      setPicked({ language: String(data.get("copy_language") ?? ""), voice: String(data.get("brand_voice") ?? "") });
    };
    form.addEventListener("change", read);
    return () => form.removeEventListener("change", read);
  }, []);

  const example = captionFor(picked.language, picked.voice);
  return (
    <div ref={ref} className="col-span-full rounded-[14px] bg-bright-snow p-5" hidden={!example}>
      <p className="text-xs text-muted-foreground">Example of this language and voice</p>
      <output className="mt-2 block text-lg" lang={htmlLang[picked.language]} dir="auto">
        {example}
      </output>
    </div>
  );
}

/** Covers the screen while "Finish setup" saves and the workspace loads. Place inside the form. */
export function FinishingOverlay() {
  const { pending, data } = useFormStatus();
  if (!pending || data?.get("intent") !== "finish") return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-white">
      <TwinLoader label="Preparing your workspace." className="text-lg" />
    </div>
  );
}
