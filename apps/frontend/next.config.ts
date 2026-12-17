import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.BUILD_CONTAINER === "true" ? "standalone" : undefined,
  async rewrites() {
    return [{ source: "/api/:path*", destination: "http://127.0.0.1:8081/:path*" }];
  },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
