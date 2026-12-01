import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const api = Number(process.env.TRELLIS_PORT ?? 3210)

export default defineConfig({
  plugins: [react()],
  define: { "process.env.IS_PREACT": JSON.stringify("false") },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.TRELLIS_DEV_UI_PORT ?? 5173),
    proxy: { "/ws": { target: `ws://127.0.0.1:${api}`, ws: true, changeOrigin: false, configure: (p) => p.on("proxyReqWs", (req) => req.setHeader("origin", `http://127.0.0.1:${api}`)) } },
  },
  build: { outDir: "dist", chunkSizeWarningLimit: 4000 },
})
