import { AuthProvider } from "@/lib/authContext";
import { SavesProvider } from "@/lib/savesContext";
import { Toaster } from "@/components/ui/Toast";
import { Snackbar } from "@/components/ui/Snackbar";
import { InAppHistoryTracker } from "@/lib/inAppHistory";
import type { Metadata, Viewport } from "next";
import { siteUrl } from "@/lib/siteUrl";
import "../globals.css";

export const viewport: Viewport = {
  maximumScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: "Here* — Discover and share favorite spots through city playlists",
  description: "For the spots you love & the places you'll go.",
  openGraph: {
    images: [{ url: "/og.png" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og.png"],
  },
};

/**
 * Shared root layout for the main app (`(main)`: home, profiles, search,
 * saves) and playlist pages (`(playlist)`: playlist view, `/new`).
 *
 * These used to be two separate root layouts, which made every move between
 * a profile and a playlist a full page load. Browser back/forward across that
 * boundary was unreliable (half-mounted sidebar, stale Router Cache), so
 * closing a playlist had to push a new entry instead of going back — which
 * made back on the profile loop to the playlist. Sharing one root keeps those
 * moves as client-side navigations, so history behaves normally.
 *
 * The sidebar/nav live in `(main)/layout.tsx` only, so playlist pages stay
 * full-screen. `(auth)` and `(admin)` remain separate root layouts.
 */
export default function AppRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <AuthProvider>
          <SavesProvider>
            <InAppHistoryTracker />
            {children}
            <Toaster />
            <Snackbar />
          </SavesProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
