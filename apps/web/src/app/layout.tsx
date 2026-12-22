import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Noto_Nastaliq_Urdu } from "next/font/google";
import { Providers } from "@/components/Providers";
import { NONCE_HEADER } from "@/lib/security/csp";
import "./globals.css";

/**
 * Urdu Nastaliq, self-hosted by next/font (no Google request from the browser, so the CSP
 * stays font-src 'self'). preload:false + the font only being used under html[lang="ur"]
 * means English users never download it.
 */
const urdu = Noto_Nastaliq_Urdu({
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: false,
  variable: "--font-urdu",
  fallback: ["Jameel Noori Nastaleeq", "serif"],
});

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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = cookieStore.get("acadivo_locale")?.value === "ur" ? "ur" : "en";
  const nonce = headerStore.get(NONCE_HEADER) ?? undefined;
  return (
    <html lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} className={urdu.variable} suppressHydrationWarning>
      <body>
        <Providers locale={locale} nonce={nonce}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
