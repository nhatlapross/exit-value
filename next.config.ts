import type { NextConfig } from "next";
import { TOKEN_IMAGE_PATTERNS } from "./lib/token-image";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Token icons, from CoinGecko's image hosts only (lib/token-image.ts).
  images: { remotePatterns: TOKEN_IMAGE_PATTERNS.map((p) => ({ ...p })) },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
