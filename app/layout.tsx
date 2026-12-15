import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import "./settings-tahoe.css";
import "./shell/shell.css";

export const metadata: Metadata = {
  title: "Vivian",
  description: "Vivian Personal Project — a mobile-first AI companion.",
  icons: {
    icon: [{ url: "/favicon.png", type: "image/png" }],
    shortcut: [{ url: "/favicon.ico", type: "image/x-icon" }],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        {/* cubism 4 core must load before pixi-live2d-display */}
        <Script
          src="/live2d/live2dcubismcore.min.js"
          strategy="beforeInteractive"
        />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
