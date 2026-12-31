"use client";

import { Suspense } from "react";
import { ReceivePayment } from "@/components/feature/platform-cash/ReceivePayment";

/** Take a payment for a school's plan or a student's AI plan. ?school=<id> starts with that school. */
export default function Page() {
  return (
    <Suspense>
      <ReceivePayment />
    </Suspense>
  );
}
