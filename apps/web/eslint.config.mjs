// ESLint 9 flat config (Next.js 16 removed `next lint`; run `npm run lint`).
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  {
    rules: {
      "react-hooks/exhaustive-deps": "warn",
      // eslint-plugin-react-hooks 7 adds React Compiler rules to "recommended". The app does not
      // use the React Compiler, and these flag valid patterns used on purpose here (reading
      // localStorage after hydration in an effect, the latest-handler ref). Same lint level as
      // before the Next 16 upgrade.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/immutability": "off",
      "react-hooks/static-components": "off",
      "react-hooks/use-memo": "off",
      "react-hooks/incompatible-library": "off",
    },
  },
  globalIgnores([".next/**", ".next-*/**", "node_modules/**", "e2e/**", "test-results/**", "playwright-report/**", "next-env.d.ts", "*.config.js", "*.config.ts", "*.config.mjs"]),
]);
