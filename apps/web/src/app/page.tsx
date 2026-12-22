"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/AuthProvider";
import { homeFor } from "@/lib/auth/roles";
import { Spinner } from "@/components/ui/states";

export default function Home() {
  const { status, user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "authenticated" && user) router.replace(homeFor(user.role));
    if (status === "anonymous") router.replace("/login");
  }, [status, user, router]);
  return <Spinner className="min-h-dvh" />;
}
