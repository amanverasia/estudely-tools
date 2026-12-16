// tesseract.js falls back to cdn.jsdelivr.net when workerPath, corePath or
// langPath is not given. The app always gives all three (src/lib/ocr-engine.ts),
// but the fallback URLs would still ship as dead code. This rewrites them to a
// same-origin path that does not exist, so a missed option fails closed (a
// 404 from this site) instead of fetching from a CDN, and the shipped JS
// mentions no CDN host (scripts/manifest-lib.mjs host allowlist).
// It is a modification of tesseract.js (Apache-2.0); see the notices.

export const CDN_PREFIX = 'https://cdn.jsdelivr.net/npm/'
export const DEAD_PATH = '/ocr/no-cdn/'

/**
 * @param {string} code
 * @param {number} expected  exact number of CDN prefixes the file should hold
 * @param {string} label     file name for the error message
 */
export function stripCdn(code, expected, label) {
  const n = code.split(CDN_PREFIX).length - 1
  if (n !== expected) throw new Error(`${label}: expected ${expected} tesseract.js CDN default(s), found ${n} (tesseract.js changed? review scripts/tesseract-no-cdn.mjs)`)
  return code.split(CDN_PREFIX).join(DEAD_PATH)
}

/** Vite plugin: applies stripCdn to the prebuilt tesseract.js ES module (one CDN default: workerPath). */
export function tesseractNoCdn() {
  return {
    name: 'tesseract-no-cdn',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').includes('/node_modules/tesseract.js/dist/tesseract.esm.min.js')) return null
      return { code: stripCdn(code, 1, 'tesseract.esm.min.js'), map: null }
    },
  }
}
