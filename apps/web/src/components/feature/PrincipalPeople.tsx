"use client";
/**
 * The principal's Students / Teachers / Parents pages.
 * Default: the read-only directory (last seen, attendance, fee to pay).
 * With ?manage=1 or ?add=1 in the address: the same add / import / edit screen the administration uses,
 * so a school whose first login is a principal can add its people on day one (the API allows both roles).
 */
import { useEffect, useState } from "react";
import { AdminPeople } from "@/components/feature/admin/People";
import { PeopleDirectory } from "@/components/feature/PeopleDirectory";

type Role = "TEACHER" | "STUDENT" | "PARENT";

/** True when the address asks for the managing screen. */
export function wantsManage(search: string): boolean {
  const sp = new URLSearchParams(search);
  return sp.get("manage") === "1" || sp.get("add") === "1";
}

export function PrincipalPeople({ role }: { role: Role }) {
  const [manage, setManage] = useState<boolean | null>(null);
  useEffect(() => setManage(wantsManage(window.location.search)), []);
  if (manage === null) return null;
  return manage ? <AdminPeople kind={role} /> : <PeopleDirectory role={role} />;
}
