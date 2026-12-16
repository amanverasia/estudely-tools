import { createRequire } from 'node:module'
import { GlobalFonts } from '@napi-rs/canvas'
import { onTestFinished } from 'vitest'

// Native canvas may have no default sans-serif face on Linux. Use real
// glyphs from the pdf.js test fixtures only for the lifetime of this test.
export function useCanvasFonts(...weights: ('Regular' | 'Bold')[]) {
  const require = createRequire(import.meta.url)
  for (const weight of weights) {
    const path = require.resolve(`pdfjs-dist/standard_fonts/LiberationSans-${weight}.ttf`)
    const key = GlobalFonts.registerFromPath(path, 'sans-serif')
    if (!key) throw new Error(`Could not register the ${weight} canvas test font`)
    onTestFinished(() => { GlobalFonts.remove(key) })
  }
}
