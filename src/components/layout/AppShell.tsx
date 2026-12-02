"use client";

import AppBar from "./AppBar";
import { AppBarProvider, useAppBar } from "@/lib/appBarContext";
import { useAuth } from "@/lib/authContext";

export default function AppShell(props: {
  nav: React.ReactNode;
  children: React.ReactNode;
  initialLoggedIn?: boolean;
}) {
  // The provider wraps the nav too, so a page's AppBarConfig can hide the
  // bottom nav (`hideBottomNav`), not just configure the top bar.
  return (
    <AppBarProvider>
      <AppShellInner {...props} />
    </AppBarProvider>
  );
}

function AppShellInner({
  nav,
  children,
  initialLoggedIn,
}: {
  nav: React.ReactNode;
  children: React.ReactNode;
  initialLoggedIn?: boolean;
}) {
  const { user } = useAuth();
  const { state: appBarState } = useAppBar();
  const showSidebar = initialLoggedIn || !!user;
  // Only reserve room at the bottom for the mobile bottom nav when it's shown.
  const reserveBottomNav = !!user && !appBarState.hideBottomNav;

  return (
    <div
      className={`flex min-h-screen transition-margin duration-400 max-w-[var(--app-max-width)] mx-auto ${showSidebar ? " lg:pl-[var(--sidebar-width)]" : ""}`}
    >
      {user && nav}
      <div className="flex-1 min-w-0 flex flex-col">
        <AppBar />
        <div
          className={`px-[var(--space-page-dynamic)] pt-[var(--space-page-md)] ${!showSidebar ? " w-full max-w-[calc(var(--app-max-width)-var(--sidebar-width))] mx-auto" : ""} ${reserveBottomNav ? "pb-[calc(var(--space-page-sm)+var(--bottomnav-height))] lg:pb-[var(--space-page-dynamic)]" : "pb-[var(--space-page-dynamic)]"}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
