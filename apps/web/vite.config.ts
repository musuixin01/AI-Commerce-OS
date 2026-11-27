import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": process.env.API_PROXY_TARGET || "http://127.0.0.1:4100" },
  },
  // Browser E2E may use the freshly built app rather than a live HMR server.
  // Preserve exactly the same local API boundary during preview testing.
  preview: {
    strictPort: true,
    proxy: { "/api": process.env.API_PROXY_TARGET || "http://127.0.0.1:4100" },
  },
  clearScreen: false,
});
