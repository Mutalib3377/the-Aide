import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Lunga Agent", description: "Your personal assistant agent: email, calendar, meetings and the rest, handled." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
