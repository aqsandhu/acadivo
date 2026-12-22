const path = require('path');

/**
 * Next.js 16 config.
 * Security headers that depend on the request (Content-Security-Policy with a per-request
 * nonce) are set in src/proxy.ts; the static ones below also cover /_next assets and files
 * in /public, which the proxy does not run for.
 */

/** Long cache for files in /public (they keep their names, so not "immutable"). */
const PUBLIC_ASSET_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Optional separate build folder (lets a build run beside a dev server).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Monorepo: trace dependencies from the repo root so .next/standalone has every package
  // (docker/Dockerfile.web runs .next/standalone/apps/web/server.js).
  outputFileTracingRoot: path.join(__dirname, '../../'),
  turbopack: {
    root: path.join(__dirname, '../../'),
  },
  reactStrictMode: true,
  // `next dev` would otherwise write an AGENTS.md into the app folder on every run.
  agentRules: false,
  // Security: do not advertise the framework.
  poweredByHeader: false,
  compress: true,
  // Smaller client bundles: only the icons / helpers actually used are bundled.
  experimental: {
    agentUpgrade: false,
    optimizePackageImports: ['lucide-react', '@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-popover'],
  },
  async headers() {
    const security = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=(), payment=(), usb=(), interest-cohort=()' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    ];
    return [
      { source: '/:path*', headers: security },
      {
        source: '/:file((?!_next/).*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2|txt|webmanifest))',
        headers: [{ key: 'Cache-Control', value: PUBLIC_ASSET_CACHE }],
      },
    ];
  },
  images: {
    // Uploaded pictures are shown with <img> (no image optimizer in use); keep this list tight.
    remotePatterns: [
      { protocol: 'http', hostname: 'localhost' },
      { protocol: 'https', hostname: 'res.cloudinary.com' },
    ],
  },
  env: {
    API_URL: process.env.API_URL,
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_URL || 'http://localhost:5000'}/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
