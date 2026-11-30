import Sidebar from "@/components/layout/Sidebar";
import BottomNav from "@/components/layout/BottomNav";
import AppShell from "@/components/layout/AppShell";
import { createClient } from "@/lib/supabase/server";
import { CreatePlaylistCityPicker } from "@/components/modals/CreatePlaylistCityPicker";

/**
 * Navigation shell (sidebar, bottom nav, app bar) for the main app pages.
 * `<html>`, `<body>` and the providers come from the shared `(app)` root
 * layout; playlist pages sit beside this group so they render without it.
 */
export default async function MainLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const initialLoggedIn = !!user;

  return (
    <>
      <AppShell
        initialLoggedIn={initialLoggedIn}
        nav={
          <>
            <Sidebar />
            <BottomNav />
          </>
        }
      >
        {children}
      </AppShell>
      <CreatePlaylistCityPicker />
    </>
  );
}
