import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@aide/ai", "@aide/core", "@aide/db", "@aide/sync"],
  serverExternalPackages: ["postgres"],
  poweredByHeader: false,
};
export default config;
