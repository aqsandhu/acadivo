import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Noto_Nastaliq_Urdu } from "next/font/google";
import localFont from "next/font/local";
import { Providers } from "@/components/Providers";
import { NONCE_HEADER } from "@/lib/security/csp";
import "./globals.css";

/** Latin faces, in the repo (SIL OFL, licences beside the files): Lexend for headings, Figtree for text. */
const sans = localFont({
  src: "./fonts/figtree-latin-wght-normal.woff2",
  weight: "300 900",
  display: "swap",
  variable: "--font-sans",
  fallback: ["ui-sans-serif", "system-ui", "Segoe UI", "Roboto", "Arial", "sans-serif"],
});
const display = localFont({
  src: "./fonts/lexend-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-display",
  fallback: ["ui-sans-serif", "system-ui", "Segoe UI", "Roboto", "Arial", "sans-serif"],
});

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
  // No generic "serif" and no metric-adjusted local fallback here: those faces have no
  // unicode-range, so every Latin name/number in Urdu mode rendered in Times New Roman.
  // Latin text must fall through to --font-sans (see globals.css html[lang="ur"] body).
  fallback: ["Jameel Noori Nastaleeq"],
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: { default: "Acadivo", template: "%s · Acadivo" },
  description: "Acadivo — one platform for every school, college and institute in Pakistan. Attendance, homework, results, fees and messages for principals, teachers, students and parents.",
  applicationName: "Acadivo",
  // SVG for modern browsers, PNGs for "Add to home screen" (Android) and iOS.
  icons: { icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/icon-192.png", sizes: "192x192", type: "image/png" }], apple: "/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f9f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1614" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = cookieStore.get("acadivo_locale")?.value === "ur" ? "ur" : "en";
  const nonce = headerStore.get(NONCE_HEADER) ?? undefined;
  return (
    <html lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} className={`${sans.variable} ${display.variable} ${urdu.variable}`} suppressHydrationWarning>
      <body>
        <Providers locale={locale} nonce={nonce}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
