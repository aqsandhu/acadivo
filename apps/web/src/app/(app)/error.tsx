"use client";

import { RouteCrash } from "@/components/ui/route-crash";

/** A broken page inside the signed-in area keeps the menu and the top bar around it. */
export default function AppRouteError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteCrash {...props} />;
}
