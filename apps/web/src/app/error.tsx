"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/states";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <ErrorState error={error} onRetry={reset} />
    </div>
  );
}
