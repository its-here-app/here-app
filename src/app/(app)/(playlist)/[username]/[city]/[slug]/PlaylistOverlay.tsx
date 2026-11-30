"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import PlaylistEditor from "./PlaylistEditor";
import { dismissAllSnackbars } from "@/components/ui/Snackbar";
import { useAuth } from "@/lib/authContext";
import { canGoBackInApp } from "@/lib/inAppHistory";

interface Props {
  playlist: any;
  isOwner: boolean;
  fromNew?: boolean;
}

export default function PlaylistOverlay({ playlist, isOwner, fromNew }: Props) {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    dismissAllSnackbars();
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") dismiss();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  function dismiss(pushTo?: string) {
    if (pushTo) {
      router.push(pushTo);
      return;
    }
    if (loading) return;
    if (!user) {
      router.push("/signin");
      return;
    }
    if (fromNew) {
      router.push(`/${playlist.profiles.username}`);
      return;
    }
    // Reached from another page of the app: go back to it, so closing doesn't
    // add a history entry (pushing the profile here made back on the profile
    // return to this playlist, looping). Otherwise (direct visit, reload,
    // shared link) there's nothing in-app to go back to, so go to the owner.
    if (canGoBackInApp()) {
      router.back();
      return;
    }
    router.push(`/${playlist.profiles.username}`);
  }

  return (
    <main
      className={`min-h-dvh bg-surface-base p-[var(--space-page-sm)] lg:pb-0 max-w-[var(--app-max-width)] mx-auto`}
    >
      <PlaylistEditor
        playlist={playlist}
        isOwner={isOwner}
        fromNew={fromNew}
        onClose={dismiss}
        closeReady={!loading}
      />
    </main>
  );
}
