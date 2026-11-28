import type { NextConfig } from "next";

const config: NextConfig = {
  output: process.env.VERBL_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  serverExternalPackages: ["better-sqlite3"],
  devIndicators: false,
};

export default config;
