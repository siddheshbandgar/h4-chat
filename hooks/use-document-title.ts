"use client";

import { useEffect } from "react";

const DEFAULT_TITLE = "Sakhi AI";

// Sets the browser tab title while mounted, so open chats are tellable apart.
export function useDocumentTitle(title?: string | null) {
  useEffect(() => {
    const trimmed = title?.trim();
    document.title = trimmed ? trimmed : DEFAULT_TITLE;

    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [title]);
}
