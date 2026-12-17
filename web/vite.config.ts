import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// `npm run build` writes web/dist, which server.py serves at http://127.0.0.1:4368/.
// `npm run dev` serves the page with HMR on :5173 and forwards /api to the running server.py;
// the X-Local-Git-Panel header and Host check in server.py still apply, so the proxy
// rewrites Host/Origin to the server's own address.
export default defineConfig({
  plugins: [vue()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4368',
        changeOrigin: true,
        headers: { Origin: 'http://127.0.0.1:4368' },
      },
    },
  },
})
