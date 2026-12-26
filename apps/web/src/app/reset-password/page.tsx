import type { Metadata } from "next";
import { ResetByLink } from "./ResetByLink";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  // No <Suspense>: every page is rendered per request (locale cookie), and a boundary here made React
  // throw away the server's form while it loaded, together with anything already typed in it.
  return <ResetByLink />;
}
