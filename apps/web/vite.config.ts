import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/assets': 'http://127.0.0.1:3000',
      '/fonts': 'http://127.0.0.1:3000',
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'app-assets',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client'],
          markdown: ['markdown-it', 'prosemirror-markdown'],
        },
      },
    },
  },
});
