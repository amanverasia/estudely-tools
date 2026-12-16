// 16.7 M px is the iOS Safari canvas ceiling; stay under it everywhere.
export const MAX_PIXELS = 16_777_216

// The dpi a page is really rendered at, or null when it is not reduced.
export function reducedDpi(wPt: number, hPt: number, dpi: number, maxPixels = MAX_PIXELS): number | null {
  const s = fitScale(wPt, hPt, dpi, maxPixels)
  return s < dpi / 72 ? Math.round(s * 72) : null
}

export function fitScale(wPt: number, hPt: number, dpi: number, maxPixels = MAX_PIXELS): number {
  const s = dpi / 72
  const px = wPt * s * hPt * s
  return px <= maxPixels ? s : Math.sqrt(maxPixels / (wPt * hPt)) * 0.999
}

export function reducedMessage(reduced: string[], dpi: number): string {
  return `${reduced.length === 1 ? 'This page was' : `${reduced.length} pages were`} too large to render at ${dpi} dpi (browsers limit images to about 16.7 megapixels), so ${reduced.length === 1 ? 'it was' : 'they were'} rendered at a lower resolution: ${reduced.slice(0, 10).join(', ')}${reduced.length > 10 ? `, and ${reduced.length - 10} more` : ''}.`
}
