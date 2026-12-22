import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Providers } from "@/components/Providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Acadivo", template: "%s · Acadivo" },
  description: "Acadivo — one platform for every school, college and institute in Pakistan. Attendance, homework, results, fees and messages for principals, teachers, students and parents.",
  applicationName: "Acadivo",
  icons: { icon: "/favicon.svg" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0b7a57" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1220" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = cookies().get("acadivo_locale")?.value === "ur" ? "ur" : "en";
  return (
    <html lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} suppressHydrationWarning>
      <head>
        {locale === "ur" && (
          <>
            <link rel="preconnect" href="https://fonts.googleapis.com" />
            <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
            {/* Loaded only for Urdu, from the root layout (app router), so it applies to every page. */}
            {/* eslint-disable-next-line @next/next/no-page-custom-font */}
            <link id="acadivo-urdu-font" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap" />
          </>
        )}
      </head>
      <body>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
