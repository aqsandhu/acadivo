"use client";

import { Suspense } from "react";
import { SchoolPlans } from "@/components/feature/platform-cash/SchoolPlans";

/** Every school's plan and how long it still runs. Nothing else of a school is shown to the super cashier. */
export default function Page() {
  return (
    <Suspense>
      <SchoolPlans />
    </Suspense>
  );
}
