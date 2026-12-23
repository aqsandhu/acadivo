import { Suspense } from "react";
import { TransportFamily } from "@/components/feature/transport/TransportFamily";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <TransportFamily />
    </Suspense>
  );
}
