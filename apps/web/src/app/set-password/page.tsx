import type { Metadata } from "next";
import { OtpPasswordFlow } from "@/components/auth/OtpPasswordFlow";

export const metadata: Metadata = { title: "Set your password" };

export default function SetPasswordPage() {
  return <OtpPasswordFlow mode="setup" />;
}
