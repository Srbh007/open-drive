// Purpose: Next.js config — security headers for every page (byte routes /r, /d, /i set their own stricter CSP).
import type { NextConfig } from "next";

// Google endpoints the browser talks to directly: avatars/thumbnails and the resumable upload PUT.
const CSP = [
  "default-src 'self'",
  // Next.js hydration uses inline scripts; no third-party script origins are allowed. `next dev` (React
  // Refresh) also needs eval — allowed in development only, never in a production build.
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://www.googleapis.com",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      // Pages only: API JSON and byte routes are excluded so their own headers stay authoritative.
      { source: "/((?!api/|r/|d/|i/|_next/).*)", headers: SECURITY_HEADERS },
    ];
  },
};

export default nextConfig;
