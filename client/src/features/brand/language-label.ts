const labels: Record<string, string> = { en: "English", english: "English", ur: "Urdu", urdu: "Urdu", roman_urdu: "Roman Urdu" };

/** The brand's copy language in words, whether it is stored as a code or already as a name. */
export const languageLabel = (stored: string | null | undefined) => labels[(stored ?? "").toLowerCase()] ?? stored ?? "";
