import { isUsStateAbbr, normalizeForMatch } from "./cityResolution";

export type AutocompleteTerm = { value: string };
export type AutocompletePrediction = {
  place_id?: string;
  description?: string;
  terms?: AutocompleteTerm[];
  types?: string[];
};

export type CitySuggestion = {
  google_place_id: string | undefined;
  display_name: string;
  is_primary: boolean;
};

/** Response of Places API (New) `places:autocomplete`, as far as we read it. */
export type NewAutocompleteResponse = {
  error?: { status?: string; message?: string };
  suggestions?: {
    placePrediction?: {
      placeId?: string;
      text?: { text?: string };
      structuredFormat?: {
        mainText?: { text?: string };
        secondaryText?: { text?: string };
      };
      types?: string[];
    };
  }[];
};

/** `X-Goog-FieldMask` covering what `predictionsFromNewApi` reads. */
export const NEW_AUTOCOMPLETE_FIELD_MASK = [
  "placeId",
  "text.text",
  "structuredFormat",
  "types",
]
  .map((f) => `suggestions.placePrediction.${f}`)
  .join(",");

/** Reshape a Places API (New) response into the legacy prediction form. It has
 *  no `terms`, so they're rebuilt from main text + comma-split secondary text. */
export function predictionsFromNewApi(
  data: NewAutocompleteResponse,
): AutocompletePrediction[] {
  return (data.suggestions ?? []).flatMap((s) => {
    const p = s.placePrediction;
    const main = p?.structuredFormat?.mainText?.text;
    if (!p?.placeId || !main) return [];
    const secondary = p.structuredFormat?.secondaryText?.text ?? "";
    const terms = [
      main,
      ...secondary.split(",").map((t) => t.trim()).filter(Boolean),
    ];
    return [
      {
        place_id: p.placeId,
        description: p.text?.text,
        terms: terms.map((value) => ({ value })),
        types: p.types,
      },
    ];
  });
}

const DISTRICT_TYPE = "sublocality_level_1";

/**
 * Place types to request: what `(cities)` stands for, plus top-level districts.
 * Google types NYC's boroughs as districts, so `(cities)` never returns them
 * ("brooklyn" gives Brooklyn MI, IA and OH, but no Brooklyn, NY).
 * Pass the results through `keepCities`.
 */
export const CITY_AND_DISTRICT_TYPES = [
  "locality",
  "administrative_area_level_3",
  DISTRICT_TYPE,
];

/**
 * Drop districts that aren't cities in their own right.
 *
 * A city here is whatever Google writes in the city part of an address, since
 * that's what spots are matched on (`resolveCityIdFromAddress`). A district
 * qualifies only when it sits directly under a US state ("Brooklyn, NY, USA":
 * addresses read "…, Brooklyn, NY 11211"). One with a parent city ("Manhattan,
 * New York, NY, USA", "Gangnam-gu, Seoul, South Korea") doesn't: its spots
 * belong to the parent, so a playlist there would never match any.
 */
export function keepCities(
  predictions: AutocompletePrediction[],
): AutocompletePrediction[] {
  return predictions.flatMap((p) => {
    if (!p.types?.includes(DISTRICT_TYPE)) return [p];
    const [name, state, country, ...rest] = (p.terms ?? []).map((t) => t.value);
    if (country !== "USA" || rest.length > 0 || !isUsStateAbbr(state)) return [];
    // Google echoes a typed article ("the bronx" -> "The Bronx") for the same
    // place, but addresses say "Bronx, NY".
    const value = name.replace(/^the /i, "");
    return [{ ...p, terms: [{ value }, { value: state }, { value: country }] }];
  });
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

  // First pass: find the first (most popular) prediction for each base name
  // (first term) *within the same country*. Scoping by country too (not just base name)
  // means "Brayton, UK" and "Brayton, Australia" each get to be primary
  // independently instead of competing — a same-named town on the other
  // side of the world shouldn't force a qualified "Brayton, NSW, Australia"
  // display. Real same-country collisions (e.g. "Portland, OR" vs
  // "Portland, ME", or "Woodside, SA" vs "Woodside, VIC" in Australia)
  // still disambiguate correctly since they share both base name and country.
  // Normalize diacritics so "Los Angeles" and "Los Ángeles" are treated as the same base.
  const baseNameFirstSeen = new Map<string, number>();
  for (let i = 0; i < predictions.length; i++) {
    const terms = predictions[i].terms ?? [];
    const base = normalizeForMatch(terms[0]?.value ?? "");
    const country = normalizeForMatch(terms[terms.length - 1]?.value ?? "");
    const key = `${base}|${country}`;
    if (!baseNameFirstSeen.has(key)) baseNameFirstSeen.set(key, i);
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

    // Primary = the most popular city for this base name *within its country*:
    // the first one in the results (Google ranks by popularity). Only trusted
    // when the query is roughly just the city name. A qualified one ("los
    // angeles chile", "brooklyn, ny") ranks by the qualifier, not popularity.
    // The +2 accounts for trailing spaces or 1-2 extra chars mid-typing.
    const queryIsGeneric =
      query.replace(/^the /, "").length <= baseKey.length + 2;
    const is_primary =
      queryIsGeneric && baseNameFirstSeen.get(dedupeKey) === i;

    return { google_place_id: p.place_id, display_name, is_primary };
  });
}
