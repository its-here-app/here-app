"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// Module-level, so it survives client-side navigations but resets on any full
// page load (direct visit, reload, link opened in a new tab, or arriving from
// a different root layout like sign-in) — exactly the cases where there's no
// in-app page to go back to.
let navigatedWithinApp = false;

/**
 * Whether this tab has client-side navigated since its last full page load,
 * meaning `router.back()` lands on another page of the app instead of leaving
 * the site or doing nothing.
 *
 * Replaces checking `document.referrer`, which only updates on full page
 * loads and so goes stale after the first client-side navigation.
 */
export function canGoBackInApp(): boolean {
  return navigatedWithinApp;
}

/** Mounted once in the `(app)` root layout. Renders nothing. */
export function InAppHistoryTracker() {
  const pathname = usePathname();
  const initialPathname = useRef(pathname);

  useEffect(() => {
    if (pathname !== initialPathname.current) navigatedWithinApp = true;
  }, [pathname]);

  return null;
}
