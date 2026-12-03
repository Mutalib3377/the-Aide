import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Aide", description: "Your executive PA" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
