// Pure: the non-blocking note shown when the browser could not find a glyph.
export function missingGlyphWarning(missing: string[], what: string): string | null {
  if (!missing.length) return null
  const shown = missing.slice(0, 8).join(' ') + (missing.length > 8 ? ' …' : '')
  return `This device may have no font for some characters in the ${what} (${shown}), so they can appear as empty boxes in the PDF. Check the result, or use a device with a font for that script.`
}
