import type { Metadata } from "next";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  // No <Suspense>: every page is rendered per request (locale cookie), and a boundary here made React
  // throw away the server's form while it loaded, together with anything already typed in it.
  return <LoginForm />;
}
