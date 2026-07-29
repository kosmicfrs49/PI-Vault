import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    proxy: {
      // Proxy API calls to the backend so the frontend is same-origin in dev.
      "/api": "http://127.0.0.1:4099",
    },
  },
});
