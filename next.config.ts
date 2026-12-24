import fs from "node:fs";
import type { NextConfig } from "next";

// Static export: the app runs completely in the browser (camera, detection,
// storage). BASE_PATH is set when hosting under a sub-path (GitHub Pages).
const basePath = process.env.BASE_PATH ?? "";

/** The files of the AI runtime are stored on the phone under its version (src/lib/tipModelBrowser.ts). */
const ortVersion: string = JSON.parse(fs.readFileSync("node_modules/onnxruntime-web/package.json", "utf8")).version;

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BASE_PATH: basePath, NEXT_PUBLIC_ORT_VERSION: ortVersion },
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
