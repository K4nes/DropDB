/** Fixed demo clock keeps every generated fixture deterministic across server and client. */
export const NOW_ISO = "2026-12-14T09:00:00.000Z";
export const NOW_MS = Date.parse(NOW_ISO);
export const DAY_MS = 86_400_000;

export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function pick<T>(rng: () => number, values: readonly T[]): T {
  return values[Math.floor(rng() * values.length)];
}

export function intBetween(rng: () => number, min: number, max: number): number {
  return Math.floor(min + rng() * (max - min + 1));
}

export function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** ISO date (YYYY-MM-DD) for a day offset behind the demo clock. */
export function daysAgo(days: number): string {
  return new Date(NOW_MS - days * DAY_MS).toISOString().slice(0, 10);
}

/** Spreads rows evenly so adjacent date windows stay comparable. */
export function recentDate(rng: () => number, spreadDays = 760): string {
  return daysAgo(intBetween(rng, 0, spreadDays));
}

/** Deterministic unique company names from a three-word space. */
const COMPANY_A = [
  "Northwind",
  "Cobalt",
  "Lumen",
  "Vertex",
  "Harbor",
  "Meridian",
  "Sable",
  "Atlas",
  "Juniper",
  "Oakline",
  "Pillar",
  "Quanta",
  "Ridgeview",
  "Solace",
  "Tandem",
  "Umber",
  "Vantage",
  "Willow",
  "Xanthe",
  "Yardley",
  "Zephyr",
  "Aperture",
  "Bramble",
  "Cinder",
  "Driftwood",
  "Ember",
  "Fathom",
  "Glint",
  "Hollow",
  "Ivory",
  "Kestrel",
  "Lantern",
  "Marlow",
  "Nimbus",
  "Orchard",
  "Pinecrest",
  "Quarry",
  "Redwood",
  "Summit",
  "Thistle",
] as const;

const COMPANY_B = [
  "Ridge",
  "Field",
  "Bay",
  "Creek",
  "Harbor",
  "Park",
  "Works",
  "Point",
  "Yard",
  "Row",
  "Lane",
  "Hill",
] as const;

const COMPANY_C = [
  "Labs",
  "Health",
  "Logistics",
  "Systems",
  "Studio",
  "Capital",
  "Retail",
  "Dynamics",
  "Collective",
  "Partners",
  "Analytics",
  "Robotics",
  "Foods",
  "Media",
  "Energy",
  "Legal",
  "Realty",
  "Travel",
  "Security",
  "Supply",
] as const;

export function companyName(index: number): string {
  const a = COMPANY_A[index % COMPANY_A.length];
  const b = COMPANY_B[Math.floor(index / COMPANY_A.length) % COMPANY_B.length];
  const c = COMPANY_C[Math.floor(index / (COMPANY_A.length * COMPANY_B.length)) % COMPANY_C.length];
  return `${a} ${b} ${c}`;
}

export function companyDomain(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "").slice(0, 18) + ".com";
}

const FIRST_NAMES = [
  "Alex",
  "Priya",
  "Noah",
  "Maya",
  "Elena",
  "Tomas",
  "Ruth",
  "Ibrahim",
  "Clara",
  "Jonas",
  "Nadia",
  "Owen",
  "Sofia",
  "Felix",
  "Amara",
  "Hugo",
  "Leila",
  "Marcus",
  "Yuki",
  "Dana",
  "Rafael",
  "Ines",
  "Kai",
  "Nora",
] as const;

const LAST_NAMES = [
  "Moreau",
  "Haddad",
  "Lindqvist",
  "Okafor",
  "Reyes",
  "Voss",
  "Bianchi",
  "Nakamura",
  "Fischer",
  "Duarte",
  "Klein",
  "Osei",
  "Marchetti",
  "Sokolov",
  "Berg",
  "Rahman",
  "Silva",
  "Novak",
  "Petrov",
  "Adler",
  "Costa",
  "Ito",
  "Weiss",
  "Ferreira",
] as const;

export function personName(index: number): string {
  return `${FIRST_NAMES[index % FIRST_NAMES.length]} ${LAST_NAMES[Math.floor(index / 7) % LAST_NAMES.length]}`;
}

export function emailFor(name: string, domain: string, variant = 0): string {
  const [first, last] = name.toLowerCase().split(" ");
  return `${first}.${last}${variant > 0 ? variant + 1 : ""}@${domain}`;
}

export function titledCase(email: string): string {
  const [local, domain] = email.split("@");
  const parts = local.split(".").map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  return `${parts.join(".")}@${domain}`;
}
