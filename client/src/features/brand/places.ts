/**
 * Places offered as suggestions for "Primary market". Bundled with the app: no lookup service,
 * nothing leaves the browser. Any other text can still be typed.
 */
export type Place = { name: string; region: string; kind: "city" | "region" | "country" };

const pakistanCities = [
  ["Karachi", "Sindh"], ["Lahore", "Punjab"], ["Islamabad", "Capital Territory"], ["Rawalpindi", "Punjab"],
  ["Faisalabad", "Punjab"], ["Multan", "Punjab"], ["Peshawar", "Khyber Pakhtunkhwa"], ["Quetta", "Balochistan"],
  ["Hyderabad", "Sindh"], ["Gujranwala", "Punjab"], ["Sialkot", "Punjab"], ["Bahawalpur", "Punjab"],
  ["Sargodha", "Punjab"], ["Sukkur", "Sindh"], ["Abbottabad", "Khyber Pakhtunkhwa"], ["Mardan", "Khyber Pakhtunkhwa"],
  ["Gujrat", "Punjab"], ["Sahiwal", "Punjab"], ["Larkana", "Sindh"], ["Rahim Yar Khan", "Punjab"],
  ["Sheikhupura", "Punjab"], ["Jhelum", "Punjab"], ["Okara", "Punjab"], ["Mirpur", "Azad Kashmir"],
  ["Muzaffarabad", "Azad Kashmir"], ["Gilgit", "Gilgit-Baltistan"], ["Swat", "Khyber Pakhtunkhwa"], ["Gwadar", "Balochistan"],
] as const;

const worldCities = [
  ["Dubai", "United Arab Emirates"], ["Abu Dhabi", "United Arab Emirates"], ["Sharjah", "United Arab Emirates"],
  ["Riyadh", "Saudi Arabia"], ["Jeddah", "Saudi Arabia"], ["Doha", "Qatar"], ["Kuwait City", "Kuwait"], ["Muscat", "Oman"],
  ["Manama", "Bahrain"], ["London", "United Kingdom"], ["Birmingham", "United Kingdom"], ["Manchester", "United Kingdom"],
  ["Bradford", "United Kingdom"], ["Toronto", "Canada"], ["Mississauga", "Canada"], ["Vancouver", "Canada"],
  ["New York", "United States"], ["Houston", "United States"], ["Chicago", "United States"], ["Los Angeles", "United States"],
  ["Sydney", "Australia"], ["Melbourne", "Australia"], ["Kuala Lumpur", "Malaysia"], ["Singapore", "Singapore"],
  ["Istanbul", "Türkiye"], ["Paris", "France"], ["Oslo", "Norway"], ["Delhi", "India"], ["Mumbai", "India"], ["Dhaka", "Bangladesh"],
] as const;

const regions = [
  ["Punjab", "Pakistan"], ["Sindh", "Pakistan"], ["Khyber Pakhtunkhwa", "Pakistan"], ["Balochistan", "Pakistan"],
  ["Gilgit-Baltistan", "Pakistan"], ["Azad Kashmir", "Pakistan"], ["Gulf (GCC)", "Middle East"], ["Pakistani diaspora", "Worldwide"],
] as const;

const countries = [
  "Pakistan", "United Arab Emirates", "Saudi Arabia", "Qatar", "Kuwait", "Oman", "Bahrain", "United Kingdom",
  "United States", "Canada", "Australia", "Malaysia", "Singapore", "Türkiye", "Germany", "France", "Norway",
  "Italy", "Spain", "Netherlands", "Sweden", "India", "Bangladesh", "Sri Lanka", "New Zealand", "Ireland",
] as const;

export const places: Place[] = [
  ...pakistanCities.map(([name, region]) => ({ name, region: `${region}, Pakistan`, kind: "city" as const })),
  ...regions.map(([name, region]) => ({ name, region, kind: "region" as const })),
  ...countries.map((name) => ({ name, region: "Country", kind: "country" as const })),
  ...worldCities.map(([name, region]) => ({ name, region, kind: "city" as const })),
];

/** Places whose name or region starts a word with the query, best matches first. */
export function searchPlaces(query: string, exclude: string[] = [], limit = 8): Place[] {
  const q = query.trim().toLowerCase();
  const taken = new Set(exclude.map((item) => item.toLowerCase()));
  const pool = places.filter((place) => !taken.has(place.name.toLowerCase()));
  if (!q) return pool.slice(0, limit);
  const score = (place: Place) => {
    const name = place.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s-]+/).some((word) => word.startsWith(q))) return 1;
    if (place.region.toLowerCase().split(/[\s,()-]+/).some((word) => word.startsWith(q))) return 2;
    return 9;
  };
  return pool
    .map((place) => ({ place, rank: score(place) }))
    .filter((item) => item.rank < 9)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((item) => item.place);
}
