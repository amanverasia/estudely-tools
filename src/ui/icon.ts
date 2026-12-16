import { family, type Item } from '../tools/catalog'

// Line drawings from the Prompt study. Use SVG nodes so the icons inherit
// the current theme and need neither an icon font nor a request per tool.
const paths = {
  terminal: 'm3 5 7 7-7 7m9 0h9',
  offline: 'M12 2v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  theme: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18Z',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5.5 5.5',
  down: 'm6 9 6 6 6-6',
  out: 'M5 19 19 5M6 5h13v13',
  paste: 'M9.5 2h5A1.5 1.5 0 0 1 16 3.5v2A1.5 1.5 0 0 1 14.5 7h-5A1.5 1.5 0 0 1 8 5.5v-2A1.5 1.5 0 0 1 9.5 2ZM8 4H6a2 2 0 0 0-2 2v14c0 1 .8 2 2 2h12c1.2 0 2-1 2-2V6a2 2 0 0 0-2-2h-2M8 12h8m-8 4h5',
  files: 'M2 18V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 10h20',
  selected: 'M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM14 2v6h6M8 14l3 3 5-5',
  applications: 'M6 2h12a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3ZM15.2 9a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0ZM6.5 18a5.6 5.6 0 0 1 11 0',
  pdf: 'M5 2h9l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V3ZM14 2v6h6M8 12h8m-8 4h5',
  images: 'M5.5 3h13a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM10 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM3 18l5-5 3 3 5-6 5 6',
  text: 'M4 8V4h16v4m-8-4v16m-4 0h8',
  data: 'M3 3h18v18H3zM3 9h18M3 15h18M10 9v12',
  qr: 'M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm11 0h3v3h4m0-4v1m-7 6h2m4 0h1',
  merge: 'M10 2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM8 6H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2m-2.5-11v6m-3-3h6',
  ocr: 'M3 8V5c0-1 1-2 2-2h3m8 0h3c1 0 2 1 2 2v3M3 16v3c0 1 1 2 2 2h3m8 0h3c1 0 2-1 2-2v-3M8 16l4-9 4 9m-7-2h6',
  zip: 'M3 4h18v5H3zM5 9v12h14V9m-9 4h4',
}

export function icon(name: keyof typeof paths) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', `icon icon-${name}`)
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  if (name === 'theme') {
    const half = document.createElementNS(ns, 'path')
    half.setAttribute('d', 'M12 3a9 9 0 0 0 0 18Z')
    half.setAttribute('fill', 'currentColor')
    svg.append(half)
  }
  return svg
}

export function toolIcon(tool: Item) {
  switch (tool.id) {
    case 'merge': return icon('merge')
    case 'image-to-text': case 'ocr': return icon('ocr')
    case 'zip': case 'unzip': case 'browse-zip': return icon('zip')
    default: return icon(family(tool))
  }
}
