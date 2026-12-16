import type { PDFPageProxy } from 'pdfjs-dist'

// Keep text assembly independent of the PDF writer. Items from pdf.js are
// positioned in PDF user space, which need not be the displayed orientation.
export interface TextItemLike {
  str: string
  transform?: readonly number[]
  width?: number
  hasEOL?: boolean
}

export async function readPageText(page: PDFPageProxy): Promise<string> {
  const { items } = await page.getTextContent()
  return assemblePageText(items.filter(it => 'str' in it), page.rotate)
}

// Group by displayed baseline (y up), then order each line left to right.
// A clear horizontal gap becomes a space; a deep vertical gap a blank line.
export function assemblePageText(items: TextItemLike[], rotation = 0): string {
  type Placed = { str: string; x: number; y: number; size: number; width: number; eol: boolean }
  const placed: Placed[] = []
  let fallback = ''
  for (const it of items) {
    if (!it.transform || it.transform.length < 6) {
      fallback += it.str + (it.hasEOL ? '\n' : '')
      continue
    }
    const m = it.transform
    const size = Math.hypot(m[2]!, m[3]!) || Math.hypot(m[0]!, m[1]!) || 12
    const x = m[4]!, y = m[5]!
    const [dx, dy] = rotation === 90 ? [y, -x] : rotation === 180 ? [-x, -y] : rotation === 270 ? [-y, x] : [x, y]
    placed.push({ str: it.str, x: dx, y: dy, size, width: it.width ?? it.str.length * size * 0.5, eol: !!it.hasEOL })
  }
  if (!placed.length) return fallback.replace(/[ \t]+/g, ' ').trim()
  placed.sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: string[] = []
  let line: Placed[] = []
  let lineY = placed[0]!.y
  let lineSize = placed[0]!.size
  const flush = () => {
    if (!line.length) return
    let text = ''
    let prev: Placed | undefined
    for (const it of line.sort((a, b) => a.x - b.x)) {
      if (prev) {
        const gap = it.x - (prev.x + prev.width)
        if (gap > prev.size * 0.25 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' '
      }
      text += it.str
      prev = it
    }
    lines.push(text.trimEnd())
    line = []
  }
  for (const it of placed) {
    if (line.length && Math.abs(it.y - lineY) > Math.max(1.5, lineSize * 0.45)) flush()
    if (!line.length) {
      if ((lineY - it.y) / Math.max(1, lineSize) > 1.9) lines.push('')
      lineY = it.y; lineSize = it.size
    }
    line.push(it)
    if (it.eol) flush()
  }
  flush()
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function buildTextDocument(pages: { index: number; text: string }[], markers: boolean): string {
  const body = pages.map(p => (markers ? `--- Page ${p.index + 1} ---\n${p.text}` : p.text)).join('\n\n')
  return `${body}\n`
}
