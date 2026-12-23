"use client";

import { PaymentsLedger } from "@/components/feature/admin/ManualBilling";

/** Every payment for Acadivo plans: offline (recorded by hand) and online (permission SUBSCRIPTIONS_MANAGE). */
export default function SuperAdminPaymentsPage() {
  return <PaymentsLedger />;
}
