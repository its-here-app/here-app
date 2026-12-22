import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  buildCitySuggestions,
  CITY_AND_DISTRICT_TYPES,
  keepCities,
  NEW_AUTOCOMPLETE_FIELD_MASK,
  predictionsFromNewApi,
  type NewAutocompleteResponse,
} from "@/lib/cityAutocomplete";
import { normalizeForMatch } from "@/lib/cityResolution";
import { placesCoolingDown, reportPlacesFailure } from "@/lib/placesStatus";

/**
 * Place Autocomplete proxy for city selection.
 *
 * Uses Places API (New), unlike the other Places routes: it can filter to
 * cities plus top-level districts, which is how NYC's boroughs are found (see
 * `keepCities`). It has its own quota, shared with scripts/backfill-cities.ts.
 *
 * Caching strategy:
 *  - Raw fetch() so Next's data cache applies. The @googlemaps SDK uses
 *    axios and bypasses this.
 *  - Queries are normalized so equivalent prefixes share a cache entry.
 *  - City lists change extremely slowly, so we cache aggressively (7 days).
 *  - Client-side this route is already debounced at 300ms.
 *
 * Quota: Places autocomplete is billed per request, so `cities` is searched
 * first and Google is only called when the typed text isn't a complete name
 * we already know (see `searchDb` / `isConfidentDbMatch`).
 */

// Shorter queries are too ambiguous to be worth a billed Places call.
const MIN_QUERY_LENGTH = 3;

// Suggestions shown in the dropdown (Places itself returns at most 5).
const MAX_SUGGESTIONS = 5;

const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";

// Cache autocomplete prefixes for 7 days. City lists are effectively static.
const CACHE_TTL_SECONDS = 60 * 60 * 24 * 7;

function escapeLike(s: string): string {
  return s.replace(/[%_\\]/g, "\\$&");
}

type CityRow = {
  google_place_id: string;
  display_name: string;
  is_primary: boolean;
};

const baseName = (c: CityRow) => normalizeForMatch(c.display_name.split(",")[0]);

/** Known cities matching the text, best first: exact base-name matches, then
 *  base-name prefixes, then primary cities, then alphabetical. */
async function searchDb(query: string): Promise<CityRow[]> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );
  const { data } = await supabase
    .from("cities")
    .select("google_place_id, display_name, is_primary")
    .ilike("display_name", `%${escapeLike(query)}%`)
    .limit(30);

  return sortCityRows((data ?? []) as CityRow[], query);
}

function sortCityRows(rows: CityRow[], query: string): CityRow[] {
  const q = normalizeForMatch(query);
  const rank = (c: CityRow) =>
    baseName(c) === q ? 0 : baseName(c).startsWith(q) ? 1 : 2;
  return rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.is_primary) - Number(a.is_primary) ||
      a.display_name.localeCompare(b.display_name),
  );
}

/** The text is a complete city name we already store ("stockholm"), not a
 *  half-typed prefix or a qualified query ("portland, me") — safe to answer
 *  without asking Google. It must be the primary city of that name: knowing
 *  only lesser ones (Zurich, KS) means the one people want may be missing. */
function isConfidentDbMatch(query: string, rows: CityRow[]): boolean {
  const q = normalizeForMatch(query);
  return rows.some((c) => c.is_primary && baseName(c) === q);
}

function dbResponse(rows: CityRow[]) {
  return NextResponse.json(
    { cities: rows.slice(0, MAX_SUGGESTIONS) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function fallbackToDb(query: string) {
  try {
    return dbResponse(await searchDb(query));
  } catch {
    return NextResponse.json(
      { cities: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}

function normalizeQuery(q: string): string {
  return q.toLowerCase().trim().replace(/\s+/g, " ");
}

export async function GET(request: NextRequest) {
  const rawQuery = request.nextUrl.searchParams.get("query");

  if (!rawQuery || rawQuery.length > 200) {
    return NextResponse.json(
      { cities: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const query = normalizeQuery(rawQuery);
  if (query.length < MIN_QUERY_LENGTH) {
    return NextResponse.json(
      { cities: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const known = await searchDb(query);
    if (isConfidentDbMatch(query, known)) return dbResponse(known);
  } catch {
    // DB unavailable: fall through to Google.
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    console.error("cities/autocomplete: GOOGLE_PLACES_API_KEY is not set");
    return NextResponse.json(
      { error: "server misconfigured" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (placesCoolingDown("new")) return fallbackToDb(query);

  try {
    // Next keys its data cache on the body too, so each query caches separately.
    const res = await fetch(AUTOCOMPLETE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": NEW_AUTOCOMPLETE_FIELD_MASK,
      },
      body: JSON.stringify({
        input: query,
        includedPrimaryTypes: CITY_AND_DISTRICT_TYPES,
      }),
      next: { revalidate: CACHE_TTL_SECONDS },
    });

    // Unlike the legacy API, errors are real HTTP errors, which Next's data
    // cache doesn't store. No retry: on a quota error it would burn more.
    if (!res.ok) {
      const { error } = (await res
        .json()
        .catch(() => ({}))) as NewAutocompleteResponse;
      reportPlacesFailure(
        "cities/autocomplete",
        error?.status ?? `HTTP ${res.status}`,
        error?.message,
        "new",
      );
      return fallbackToDb(query);
    }

    const data = (await res.json()) as NewAutocompleteResponse;
    const cities = buildCitySuggestions(
      keepCities(predictionsFromNewApi(data)),
      query,
    ).slice(0, MAX_SUGGESTIONS);

    return NextResponse.json(
      { cities },
      {
        headers: {
          "Cache-Control":
            "public, s-maxage=604800, max-age=86400, stale-while-revalidate=604800",
        },
      },
    );
  } catch (error) {
    console.error(
      "cities/autocomplete: fetch threw",
      error instanceof Error ? error.name : "unknown",
    );
    return fallbackToDb(query);
  }
}
