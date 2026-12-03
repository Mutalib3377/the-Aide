import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@aide/core", "@aide/db"],
  serverExternalPackages: ["postgres"],
  poweredByHeader: false,
};
export default config;
