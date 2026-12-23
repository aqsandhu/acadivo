"use client";
import { useEffect } from "react";

/** Sets the browser tab title ("Fees · Acadivo") from a client page's heading. */
export function DocumentTitle({ title }: { title: string }) {
  useEffect(() => {
    const clean = title.trim();
    if (!clean) return;
    const previous = document.title;
    document.title = `${clean} · Acadivo`;
    return () => {
      document.title = previous;
    };
  }, [title]);
  return null;
}
