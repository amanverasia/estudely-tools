// These are the utility entry points in views/utility-page.ts. Everything
// below them (including nested imports, CSS and worker bundles) is discovered
// from the build, not by guessing the names of hashed chunks.
const FAMILIES = {
  applications: ['applications', 'packet', 'personalise', 'print-sheets', 'education'],
  images: ['images', 'background', 'media'],
  files: ['files', 'folders', 'chains'],
  data: ['data', 'csv-editor', 'json-workbench', 'finance'],
  text: ['text'],
  qr: ['qr'],
}
// Workflows is a second way to reach a subset of these families, not a
// seventh utility bundle. Keep in sync with inCategory() in tools/catalog.
const RECIPES = new Set(['workflows', 'submission', 'photo-scan', 'applications', 'packet', 'personalise', 'chains', 'images', 'data', 'qr'])
const PDF_TOOLS = ['pdf', 'applications', 'files', 'recipes']
const LANGUAGES = ['eng', 'hin', 'guj']
export const offlineParts = new Set(['pdf', ...Object.keys(FAMILIES), 'recipes', ...LANGUAGES, 'matte'])

// Same feature probes as Tesseract 7 (wasm-feature-detect). The estimate and
// worker use the same ordered list; the non-SIMD core is the fallback.
export const probes = [
  ['relaxedsimd', [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]],
  ['simd', [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]],
]

export function offlineGroups(manifest, workers) {
  const owners = new Map()
  const engines = new Map()
  const seen = new Set()
  function claim(file, group) {
    if (!owners.has(file)) owners.set(file, new Set())
    owners.get(file).add(group)
  }
  function visit(key, group) {
    const mark = `${group}:${key}`
    if (seen.has(mark)) return
    seen.add(mark)
    const chunk = manifest[key]
    if (!chunk) throw new Error(`Offline graph: missing chunk ${key}`)
    claim(chunk.file, group)
    for (const file of [...chunk.css ?? [], ...chunk.assets ?? []]) {
      for (const asset of workers.get(file) ?? [file]) claim(asset, group)
    }
    for (const dep of chunk.imports ?? []) visit(dep, group)
    // Lazy chunks import helpers from the shell. Following the shell's
    // dispatcher again would pull the entire app into every collection.
    if (chunk.isEntry) return
    for (const dep of chunk.dynamicImports ?? []) {
      // Home, the file inspector and the tray have optional PDF-only paths.
      // Walking those as shell imports would give a QR-only copy all of pdf.js.
      if (group === 'shell' && ['home-preview-pdf', 'inspection-pdf', 'page-match-render', 'render'].includes(manifest[dep].name)) {
        for (const pdfGroup of PDF_TOOLS) visit(dep, pdfGroup)
      } else visit(dep, group)
    }
  }

  visit('index.html', 'shell')
  for (const key of manifest['index.html'].dynamicImports ?? []) {
    const { name } = manifest[key]
    const family = Object.keys(FAMILIES).find(k => FAMILIES[k].includes(name))
    if (!family && key.startsWith('src/utilities/') && name !== 'pixels') {
      throw new Error(`Offline graph: assign ${key} to a collection`)
    }
    // Rolldown can hoist a PDF definition used by a workflow into a
    // shared (_...) chunk. The pixel helper is also used by result actions.
    const pdf = key.startsWith('src/tools/defs/') || key.startsWith('_') || name === 'render'
    visit(key, family ?? (pdf && name !== 'pixels' ? 'pdf' : 'shell'))
    if (RECIPES.has(name)) visit(key, 'recipes')
    if (name === 'submission') visit(key, 'applications')
  }

  // The shell creates OpsClient, but only these collections ever spawn it.
  // Text to PDF needs the writer, not qpdf or compression.
  for (const [entry, assets] of workers) {
    if (!entry.startsWith('assets/ops.worker-')) continue
    for (const file of assets) {
      const extra = /^assets\/(?:qpdf|canvas-codec|pdf-compress)-/.test(file)
      owners.set(file, new Set(extra ? PDF_TOOLS : [...PDF_TOOLS, 'text']))
      engines.set(file, extra ? 'qpdf' : 'writer')
    }
  }
  const render = new Set()
  for (const chunk of Object.values(manifest)) {
    if (chunk.name !== 'render' && !chunk.assets?.some(f => f.includes('/pdf.worker.'))) continue
    engines.set(chunk.file, 'renderer')
    for (const group of owners.get(chunk.file) ?? []) render.add(group)
    for (const file of chunk.assets ?? []) if (file.includes('/pdf.worker.')) engines.set(file, 'renderer')
  }
  return path => {
    if (path === 'models/matte.json') return { groups: ['matte'] }
    if (path.startsWith('models/')) throw new Error(`Offline graph: model needs a separate opt-in: ${path}`)
    const language = /^ocr\/lang\/(eng|hin|guj)\.traineddata\.gz$/.exec(path)
    if (language) return { groups: [language[1]] }
    if (path.startsWith('ocr/') || path.startsWith('assets/tesseract.')) return { groups: LANGUAGES, engine: 'ocr' }
    if (path.startsWith('pdfjs/')) return { groups: render.has('shell') ? [] : [...render].sort(), engine: 'renderer' }
    const groups = owners.get(path)
    // Public shell files (notices, theme, icons, etc.) are not in Vite's graph.
    if (!groups && path.startsWith('assets/') && !path.endsWith('.map')) throw new Error(`Offline graph: unowned build file ${path}`)
    return { groups: !groups || groups.has('shell') ? [] : [...groups].sort(), engine: engines.get(path) }
  }
}

// The public estimate carries neither paths nor the build graph. Every file
// belongs to exactly one row; groups are alternatives, not a multiplier.
export function sizeTable(entries) {
  const rows = new Map()
  for (const { groups, bytes, engine, core } of entries) {
    const key = `${groups.join(',')}:${engine ?? ''}:${core ?? ''}`
    if (!rows.has(key)) rows.set(key, { groups, bytes: 0, engine, core })
    rows.get(key).bytes += bytes
  }
  return JSON.stringify({ probes, rows: [...rows.values()] })
}
