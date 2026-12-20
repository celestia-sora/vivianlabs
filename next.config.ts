import type { NextConfig } from "next";

const landingCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  devIndicators: false,
  logging: { incomingRequests: { ignore: [/\/api\/google\/workspace\/(?:calendar|gmail)\/callback/] } },
  async rewrites() {
    return [{ source: "/home", destination: "/vivian-home/index.html" }];
  },
  async headers() {
    return ["/home", "/vivian-home/index.html"].map((source) => ({
      source,
      headers: [{ key: "Content-Security-Policy", value: landingCsp }],
    }));
  },
};

export default nextConfig;