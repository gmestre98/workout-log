/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// The Go server serves the built app and the API from the same origin in
// production. In dev, proxy /api and /auth to the local Go server on :8080.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      workbox: {
        // The typeface is part of the app shell, so it is there offline too.
        globPatterns: ["**/*.{js,css,html,woff2}"],
        // The service worker's SPA navigation fallback must NOT swallow server
        // routes: /auth/* (Google OAuth redirects) and /api/* must hit the
        // network, otherwise clicking "Sign in" just re-serves index.html.
        navigateFallbackDenylist: [/^\/auth\//, /^\/api\//],
        // Cache GET reads from the API so the app renders offline from the last
        // seen data (routine, history, streak). NetworkFirst keeps it fresh
        // when online and falls back to cache when offline. Writes (PUT/POST/
        // DELETE) are never cached — offline writes go through the day-log
        // outbox in dayStore.ts, which replays them on reconnect.
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) =>
              url.pathname.startsWith("/api/") && request.method === "GET",
            handler: "NetworkFirst",
            options: {
              cacheName: "api-cache",
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
      manifest: {
        name: "Workout Log",
        short_name: "Workout Log",
        description: "Track your daily workout routine, one exercise at a time",
        theme_color: "#eef0f1",
        background_color: "#eef0f1",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8080",
      "/auth": "http://localhost:8080",
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: false,
  },
});
