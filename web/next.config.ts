import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

// Pin the project root: there is a stray package-lock.json higher up in $HOME.
const root = fileURLToPath(new URL(".", import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: root,
  turbopack: { root },
  // Local UI work against the running API: CRM_DEV_API=http://127.0.0.1:8088
  ...(process.env.CRM_DEV_API ? {rewrites: () => [{source: "/api/:path*", destination: `${process.env.CRM_DEV_API}/api/:path*`}]} : {}),
};

export default nextConfig;
