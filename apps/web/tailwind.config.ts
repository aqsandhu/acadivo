import type { Config } from "tailwindcss";

const hsl = (v: string) => `hsl(var(${v}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    container: { center: true, padding: "1rem", screens: { "2xl": "1400px" } },
    extend: {
      colors: {
        border: hsl("--border"),
        input: hsl("--input"),
        ring: hsl("--ring"),
        background: hsl("--background"),
        foreground: hsl("--foreground"),
        primary: { DEFAULT: hsl("--primary"), foreground: hsl("--primary-foreground"), soft: hsl("--primary-soft") },
        secondary: { DEFAULT: hsl("--secondary"), foreground: hsl("--secondary-foreground") },
        destructive: { DEFAULT: hsl("--destructive"), foreground: hsl("--destructive-foreground") },
        success: { DEFAULT: hsl("--success"), foreground: hsl("--success-foreground") },
        warning: { DEFAULT: hsl("--warning"), foreground: hsl("--warning-foreground") },
        info: { DEFAULT: hsl("--info"), foreground: hsl("--info-foreground") },
        muted: { DEFAULT: hsl("--muted"), foreground: hsl("--muted-foreground") },
        accent: { DEFAULT: hsl("--accent"), foreground: hsl("--accent-foreground") },
        popover: { DEFAULT: hsl("--popover"), foreground: hsl("--popover-foreground") },
        card: { DEFAULT: hsl("--card"), foreground: hsl("--card-foreground") },
        sidebar: { DEFAULT: hsl("--sidebar"), foreground: hsl("--sidebar-foreground"), muted: hsl("--sidebar-muted"), accent: hsl("--sidebar-accent") },
        marigold: hsl("--marigold"),
        /** Areas of school life — see lib/areas.ts. */
        area: {
          pine: hsl("--area-pine"),
          leaf: hsl("--area-leaf"),
          sky: hsl("--area-sky"),
          violet: hsl("--area-violet"),
          marigold: hsl("--area-marigold"),
          teal: hsl("--area-teal"),
          indigo: hsl("--area-indigo"),
          coral: hsl("--area-coral"),
          rose: hsl("--area-rose"),
          clay: hsl("--area-clay"),
          slate: hsl("--area-slate"),
          on: hsl("--area-on"),
        },
        chart: {
          1: hsl("--chart-1"),
          2: hsl("--chart-2"),
          3: hsl("--chart-3"),
          4: hsl("--chart-4"),
          5: hsl("--chart-5"),
        },
      },
      fontFamily: {
        display: ["var(--font-display)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Arial", "sans-serif"],
        urdu: ["var(--font-urdu)", '"Noto Nastaliq Urdu"', '"Jameel Noori Nastaleeq"', "serif"],
      },
      borderRadius: {
        "3xl": "1.75rem",
        "2xl": "1.25rem",
        xl: "1rem",
        lg: "calc(var(--radius) - 2px)",
        md: "calc(var(--radius) - 4px)",
        sm: "calc(var(--radius) - 7px)",
      },
      boxShadow: {
        soft: "0 1px 2px hsl(var(--shadow-color) / 0.04), 0 6px 20px -8px hsl(var(--shadow-color) / 0.10)",
        lift: "0 2px 6px hsl(var(--shadow-color) / 0.06), 0 18px 40px -16px hsl(var(--shadow-color) / 0.28)",
        tile: "inset 0 1px 0 rgb(255 255 255 / 0.22), 0 6px 14px -6px hsl(var(--shadow-color) / 0.35)",
      },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
        rise: { from: { opacity: "0", transform: "translateY(8px)" }, to: { opacity: "1", transform: "none" } },
        "draw-tick": { to: { strokeDashoffset: "0" } },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        rise: "rise 0.32s cubic-bezier(.2,.7,.3,1) both",
        "draw-tick": "draw-tick 0.45s 0.1s ease-out forwards",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
