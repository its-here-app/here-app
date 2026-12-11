import { normalizeForMatch } from "./cityResolution";

export type AutocompleteTerm = { value: string };
export type AutocompletePrediction = {
  place_id?: string;
  description?: string;
  terms?: AutocompleteTerm[];
};

export type CitySuggestion = {
  google_place_id: string | undefined;
  display_name: string;
  is_primary: boolean;
};

const prediction = (place_id: string, ...terms: string[]): AutocompletePrediction => ({
  place_id,
  description: terms.join(", "),
  terms: terms.map((value) => ({ value })),
});

/**
 * NYC boroughs, which Places' `(cities)` filter never returns: it only keeps
 * `locality` / `administrative_area_level_3` results, and Google types the
 * boroughs as `sublocality_level_1`. So "brooklyn" comes back as Brooklyn MI,
 * IA and OH with no Brooklyn, NY at all. Google addresses in these boroughs
 * read "…, Brooklyn, NY 11211, USA", so as cities they also let spots there
 * resolve to them (`resolveCityIdFromAddress`). Place IDs are the ones
 * `types=(regions)` returns for each borough.
 *
 * Manhattan is left out on purpose: its addresses say "New York, NY", so
 * Manhattan spots already belong to New York.
 */
const NYC_BOROUGHS: AutocompletePrediction[] = [
  prediction("ChIJCSF8lBZEwokRhngABHRcdoI", "Brooklyn", "NY", "USA"),
  prediction("ChIJK1kKR2lDwokRBXtcbIvRCUE", "Queens", "NY", "USA"),
  prediction("ChIJsXxpOlWLwokRd1zxj6dDblU", "Bronx", "NY", "USA"),
  prediction("ChIJ59T0ee9FwokReLy6NIUfJ1A", "Staten Island", "NY", "USA"),
];

const NYC_BOROUGH_IDS = new Set(NYC_BOROUGHS.map((b) => b.place_id));

/** Boroughs the typed text could be heading for: "broo", "brooklyn",
 *  "brooklyn, ny", "the bronx". `query` is already normalized. */
export function boroughPredictionsFor(query: string): AutocompletePrediction[] {
  const q = normalizeForMatch(query.replace(/,/g, " ")).replace(/^the /, "");
  if (!q) return [];
  return NYC_BOROUGHS.filter((p) =>
    normalizeForMatch(p.description!.replace(/,/g, "")).startsWith(q),
  );
}

/** Put the boroughs matching `query` ahead of Google's predictions, so they
 *  rank as the primary city for their name ("Brooklyn" means NY, not MI). */
export function withBoroughs(
  predictions: AutocompletePrediction[],
  query: string,
): AutocompletePrediction[] {
  const boroughs = boroughPredictionsFor(query);
  const ids = new Set(boroughs.map((b) => b.place_id));
  return [...boroughs, ...predictions.filter((p) => !ids.has(p.place_id))];
}

/**
 * Turn Places autocomplete predictions into city suggestions: the canonical
 * `display_name` stored in `cities` plus the `is_primary` flag. Shared by the
 * autocomplete route and the city backfill script so both name cities the
 * same way.
 *
 * `query` is the normalized text the user typed (lowercased, trimmed).
 */
export function buildCitySuggestions(
  predictions: AutocompletePrediction[],
  query: string,
): CitySuggestion[] {
  // Determine is_primary for each prediction. Google returns results ranked
  // by popularity, so the first occurrence of a base name is the most well-known city.

  // First pass: find which base names (first term) appear more than once
  // *within the same country*. Scoping by country too (not just base name)
  // means "Brayton, UK" and "Brayton, Australia" each get to be primary
  // independently instead of competing — a same-named town on the other
  // side of the world shouldn't force a qualified "Brayton, NSW, Australia"
  // display. Real same-country collisions (e.g. "Portland, OR" vs
  // "Portland, ME", or "Woodside, SA" vs "Woodside, VIC" in Australia)
  // still disambiguate correctly since they share both base name and country.
  // Normalize diacritics so "Los Angeles" and "Los Ángeles" are treated as the same base.
  const baseNameFirstSeen = new Map<string, number>();
  const baseNameDupes = new Set<string>();
  for (let i = 0; i < predictions.length; i++) {
    const terms = predictions[i].terms ?? [];
    const base = normalizeForMatch(terms[0]?.value ?? "");
    const country = normalizeForMatch(terms[terms.length - 1]?.value ?? "");
    const key = `${base}|${country}`;
    if (baseNameFirstSeen.has(key)) {
      baseNameDupes.add(key);
    } else {
      baseNameFirstSeen.set(key, i);
    }
  }

  // Second pass: build each city's full canonical name and is_primary flag.
  //  - `display_name`: always the full qualified name for storage.
  //    UI display shortening is handled at render time via `formatCityDisplay(name, is_primary)`.
  //  - `is_primary`: determines whether to show the short base name in the UI.
  return predictions.map((p, i) => {
    const terms = p.terms ?? [];
    const baseName = terms[0]?.value ?? p.description ?? "";
    const baseKey = normalizeForMatch(baseName);
    const countryKey = normalizeForMatch(terms[terms.length - 1]?.value ?? "");
    const dedupeKey = `${baseKey}|${countryKey}`;
    const isUS = terms[terms.length - 1]?.value === "USA";

    // Full canonical name: built from Google's `terms` (already split into
    // city / region / country) rather than the raw `description` field.
    // `description` smashes some locales' city+region together with no
    // separator (e.g. Australia: "Sydney NSW, Australia" instead of
    // "Sydney, NSW, Australia"), while `terms` stays cleanly split for
    // every locale — joining it reproduces `description` exactly
    // everywhere else, and additionally fixes Australia/similar cases.
    // US cities drop the trailing "USA" term (stored as bare "City, ST").
    const display_name = isUS
      ? terms.slice(0, -1).map((t) => t.value).join(", ")
      : terms.length > 0
        ? terms.map((t) => t.value).join(", ")
        : (p.description ?? baseName);

    // Primary = the most popular city for this base name *within its country*.
    // - If same-country duplicates exist in results, the first one wins (Google ranks by popularity).
    // - If unique within its country, only mark primary if the user's query is roughly
    //   just the city name (not qualified with a country/state like "los angeles chile").
    //   The +2 accounts for trailing spaces or 1-2 extra chars mid-typing.
    const queryIsGeneric = query.length <= baseKey.length + 2;
    // A borough is always the primary city for its name, however the query
    // was typed ("brooklyn, ny" still means plain "Brooklyn").
    const is_primary = NYC_BOROUGH_IDS.has(p.place_id)
      ? true
      : baseNameDupes.has(dedupeKey)
      ? baseNameFirstSeen.get(dedupeKey) === i
      : queryIsGeneric;

    return { google_place_id: p.place_id, display_name, is_primary };
  });
}
