import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Darts – Freundesrunde",
    short_name: "Darts",
    description: "Dart-Zähler mit Kamera-Erkennung für unsere Freundesgruppe",
    start_url: `${base}/`,
    scope: `${base}/`,
    display: "standalone",
    orientation: "any",
    background_color: "#0b0f14",
    theme_color: "#0b0f14",
    icons: [
      { src: `${base}/icon-192.png?v=2`, sizes: "192x192", type: "image/png" },
      { src: `${base}/icon-512.png?v=2`, sizes: "512x512", type: "image/png" },
    ],
  };
}
