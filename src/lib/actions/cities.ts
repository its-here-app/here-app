"use server";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { geocodeCity } from "@/lib/geocodeCity";

export async function upsertCityAction(params: {
  google_place_id: string;
  display_name: string;
  is_primary?: boolean;
}): Promise<string> {
  const admin = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  // Upsert: insert if new, update display_name if changed. is_primary is only
  // ever raised: false can just mean the user typed a qualified name
  // ("brooklyn, ny"), which says nothing about how well known the city is.
  const row: Record<string, unknown> = {
    google_place_id: params.google_place_id,
    display_name: params.display_name,
  };
  if (params.is_primary) row.is_primary = true;

  // Check if this city already has coordinates; if not, resolve them.
  // Geocoded from the display name via Open-Meteo rather than from the place
  // ID via Google — see src/lib/geocodeCity.ts for why. Failure is
  // non-critical: the city still gets upserted, just without weather, and
  // api/weather retries the lookup the next time it needs coordinates.
  const { data: existing } = await admin
    .from("cities")
    .select("latitude")
    .eq("google_place_id", params.google_place_id)
    .maybeSingle();

  if (!existing?.latitude) {
    const coords = await geocodeCity(params.display_name);
    if (coords) {
      row.latitude = coords.latitude;
      row.longitude = coords.longitude;
    }
  }

  const { data: upserted, error } = await admin
    .from("cities")
    .upsert(row, { onConflict: "google_place_id" })
    .select("id")
    .single();

  if (error) throw error;
  return upserted.id;
}
