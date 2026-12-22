import { Suspense } from "react";
import type { Metadata } from "next";
import { ChatApp } from "@/components/feature/chat/ChatApp";

export const metadata: Metadata = { title: "Messages" };

export default function MessagesPage() {
  return (
    <Suspense>
      <ChatApp />
    </Suspense>
  );
}
