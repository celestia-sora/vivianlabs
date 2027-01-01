import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import "./settings-tahoe.css";
import "../public/vivian-choice-drawer.css";
import "./shell/shell.css";
import "./shell/loading-indicators.css";
import "./shell/expressive-motion.css";
import { VivianThemeSync } from "./shell/theme";
import { VivianLocaleSync } from "@/lib/i18n/client";
import { VivianInteractionHaptics } from "./components/interaction-haptics";

export const metadata: Metadata = {
  title: "Vivian",
  description: "Vivian Personal Project — a mobile-first AI companion.",
  icons: {
    icon: [{ url: "/favicon.png", type: "image/png" }],
    shortcut: [{ url: "/favicon.ico", type: "image/x-icon" }],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th" className="h-full antialiased">
      <head>
        {/* cubism 4 core must load before pixi-live2d-display */}
        <Script
          src="/live2d/live2dcubismcore.min.js"
          strategy="beforeInteractive"
        />
      </head>
      <body className="min-h-full flex flex-col">
        <VivianLocaleSync />
        <VivianThemeSync />
        <VivianInteractionHaptics />
        {children}
      </body>
    </html>
  );
}
