"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import type { Locale } from "@/lib/i18n/core";
import { AuthProvider } from "@/lib/auth/AuthProvider";
import { RealtimeProvider } from "@/lib/realtime/RealtimeProvider";
import { NotificationsProvider } from "@/lib/realtime/NotificationsProvider";
import { ToastProvider } from "@/components/ui/toaster";
// First popstate listener on the window (before the router's): see the note in that file.
import "@/lib/hooks/quietHistory";

export function Providers({ children, locale, nonce }: { children: ReactNode; locale: Locale; nonce?: string }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange nonce={nonce}>
      <I18nProvider initialLocale={locale}>
        <ToastProvider>
          <AuthProvider>
            <RealtimeProvider>
              <NotificationsProvider>{children}</NotificationsProvider>
            </RealtimeProvider>
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
