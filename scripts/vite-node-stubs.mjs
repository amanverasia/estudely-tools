// @neslinesli93/qpdf-wasm's Emscripten glue imports node:fs/path/crypto inside
// a Node-only branch (guarded by an environment check) that never runs in the
// browser. Vite would externalize them with a "Module has been externalized for
// browser compatibility" warning. Resolve exactly those imports, from that one
// package, to an empty module so the build is warning-free and the intent is
// documented here. Other importers are untouched.
const STUBBED = new Set(['fs', 'path', 'crypto'])
const STUB_ID = '\0qpdf-node-stub'

export function qpdfNodeStubs() {
  return {
    name: 'qpdf-node-stubs',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer && STUBBED.has(source) && importer.replace(/\\/g, '/').includes('/node_modules/@neslinesli93/qpdf-wasm/')) return STUB_ID
      return null
    },
    load(id) {
      return id === STUB_ID ? 'export default {}\n' : null
    },
  }
}
