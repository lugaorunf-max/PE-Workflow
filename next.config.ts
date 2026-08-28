import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // EdgeOne Pages can deploy the App Router directly. Standalone output also
  // keeps the existing Docker/CloudBase deployment path available as a fallback.
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/data/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
