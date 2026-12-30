/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const nextConfig = {
  experimental: {
    // Uploads pass through the /api proxy below, and Next cuts bodies at 10 MB by default, which
    // makes larger uploads hang and fail. Must stay above MAX_OWN_FILE_BYTES (100 MB) in
    // packages/app/src/posts/own-media.ts, with room for the form around the file.
    middlewareClientMaxBodySize: "110mb"
  },
  async rewrites() {
    // Proxy every /api/* call server-side to the Fastify API, so the browser sees everything
    // as same-origin (localhost:3000) and the session cookie's implicit domain matches —
    // see packages/core/src/env.ts (WEB_PUBLIC_BASE_URL) and docs/decisions.md.
    // The other paths are the API's public ones: property pages, forms, and callbacks from Sarvam,
    // Meta and Razorpay. Passing them on lets one domain serve everything. /admin is left out on
    // purpose, so it can only be used on the server itself.
    const paths = ["api", "s", "t", "public", "sarvam", "webhooks", "meta"].map((p) => `/${p}/:path*`);
    return ["/healthz", ...paths].map((path) => ({ source: path, destination: `${API_ORIGIN}${path}` }));
  }
};

export default nextConfig;
