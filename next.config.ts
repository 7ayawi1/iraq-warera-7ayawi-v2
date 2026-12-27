import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async rewrites() {
    return {
      // The Iraq WarEra (7ayawi) single-page app lives in /public/index.html
      beforeFiles: [{ source: "/", destination: "/index.html" }],
      afterFiles: [],
      // Any unknown, non-API, non-file path falls back to the SPA shell
      fallback: [{ source: "/:path((?!api/|assets/|data/)[^.]*)", destination: "/index.html" }],
    };
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/index.html",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
      {
        source: "/assets/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
