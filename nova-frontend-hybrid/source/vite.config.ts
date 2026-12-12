import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Make the production HTML safe for Electron `file://` loads:
 * - relative asset URLs (`base: './'`)
 * - classic IIFE script (Chromium blocks ES modules from origin `null`)
 * - no `crossorigin` / modulepreload
 * Dev server must keep `type="module"` — only rewrite during `vite build`.
 */
function fileProtocolHtml() {
  return {
    name: 'file-protocol-html',
    apply: 'build' as const,
    transformIndexHtml(html: string) {
      return html
        .replace(/\s+crossorigin(?:="[^"]*")?/g, '')
        // Modules defer by default; classic IIFE scripts must defer so #root exists.
        .replace(/<script type="module"\s+/g, '<script defer ')
        .replace(/<link rel="modulepreload"[^>]*>/g, '')
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), fileProtocolHtml()],
  build: {
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(rootDir, './src'),
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    host: 'localhost',
  },
  preview: {
    port: 5174,
    strictPort: true,
    host: 'localhost',
  },
})
