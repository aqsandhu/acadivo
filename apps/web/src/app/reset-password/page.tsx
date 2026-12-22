import { Suspense } from "react";
import type { Metadata } from "next";
import { ResetByLink } from "./ResetByLink";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetByLink />
    </Suspense>
  );
}
