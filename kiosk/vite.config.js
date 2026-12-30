import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    // Rules shared with the Cloud Functions. They live in functions/ because
    // only that folder is uploaded when functions deploy.
    alias: { '@shared': fileURLToPath(new URL('./functions/shared', import.meta.url)) },
    dedupe: ['luxon'],
  },
  // Loaded on the first PDF. Without this the dev server finds them mid-click
  // and reloads the page.
  optimizeDeps: { include: ['jspdf', 'jspdf-autotable'] },
  build: {
    rollupOptions: {
      output: {
        // Vendor code changes far less often than app code. Splitting it out
        // means a deploy that only touches src/ leaves these chunks' hashes —
        // and so the browser's cached copies — intact, and lets them download
        // in parallel with the app chunk on a cold load.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](@firebase|firebase)[\\/]/.test(id)) return 'firebase';
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
})
