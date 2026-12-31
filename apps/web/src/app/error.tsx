"use client";

import { RouteCrash } from "@/components/ui/route-crash";

export default function RouteError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteCrash {...props} />;
}
