import type { ReactNode } from "react";
import { ChildProvider } from "@/components/learner/ChildContext";

export default function ParentLayout({ children }: { children: ReactNode }) {
  return <ChildProvider>{children}</ChildProvider>;
}
