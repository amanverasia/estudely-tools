import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import { qpdfNodeStubs } from './scripts/vite-node-stubs.mjs'
import { tesseractNoCdn } from './scripts/tesseract-no-cdn.mjs'

// Vite's main manifest names each worker but omits its own dynamic chunks
// and wasm. Keep the sibling files together for the offline dependency walk.
// scripts/precache.mjs consumes and removes both kinds of build metadata.
const workerManifest = (): Plugin => ({
  name: 'offline-worker-manifest',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const entry = Object.values(bundle).find(f => f.type === 'chunk' && f.isEntry)
    if (!entry) return
    this.emitFile({
      type: 'asset', fileName: `.vite/${entry.name}.json`,
      source: JSON.stringify({ file: entry.fileName, assets: Object.keys(bundle).sort() }),
    })
  },
})

export default defineConfig({
  build: { outDir: 'dist', emptyOutDir: true, assetsDir: 'assets', target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1500, manifest: true },
  plugins: [qpdfNodeStubs(), tesseractNoCdn()],
  worker: { format: 'es', plugins: () => [qpdfNodeStubs(), workerManifest()] },
  // pdf.js and qpdf ship their own wasm; Vite must not try to inline them.
  assetsInclude: ['**/*.wasm'],
  test: { isolate: false, setupFiles: ['src/test/reset.ts'], environment: 'node', include: ['src/**/*.test.ts'], css: { include: [/styles\.css/] } },
})
