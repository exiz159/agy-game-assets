import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  root: '.',
  build: {
    outDir: 'dist-card',
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'card.html'),
      output: {
        entryFileNames: 'card.js',
        assetFileNames: '[name][extname]',
      },
    },
  },
});
