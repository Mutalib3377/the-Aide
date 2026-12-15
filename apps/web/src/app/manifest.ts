import type { MetadataRoute } from "next";

/** Lets her add Lunga to her phone's home screen with its own icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Lunga Agent",
    short_name: "Lunga",
    description: "Your executive assistant: email, calendar, promises and the rest, handled.",
    start_url: "/",
    display: "standalone",
    background_color: "#eef3ef",
    theme_color: "#0c4a2d",
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { src: "/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
      { src: "/icon-512.png", type: "image/png", sizes: "512x512", purpose: "maskable" },
    ],
  };
}
