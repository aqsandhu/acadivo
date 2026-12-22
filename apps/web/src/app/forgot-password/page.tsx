import type { Metadata } from "next";
import { OtpPasswordFlow } from "@/components/auth/OtpPasswordFlow";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return <OtpPasswordFlow mode="reset" />;
}
