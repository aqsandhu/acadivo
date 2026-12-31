"use client";

import { Suspense } from "react";
import { PlanPaymentsLedger } from "@/components/feature/platform-cash/PlanPaymentsLedger";

/** Every payment for a plan bought from Acadivo, its receipt and take-back requests. */
export default function Page() {
  return (
    <Suspense>
      <PlanPaymentsLedger />
    </Suspense>
  );
}
