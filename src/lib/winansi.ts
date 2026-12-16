// True when every character can be drawn by the built-in Helvetica (pdf-lib's
// WinAnsi encoding). Kept free of pdf-lib so the main thread can import it
// without pulling pdf-lib into the page bundle; winansi.test.ts pins it to
// pdf-lib's own encodeText so the two cannot drift apart.
// Note: \n, \r and \t are NOT encodable (pdf-lib throws), so they count as non-WinAnsi.
const EXTRAS = new Set([
  0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc,
  0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e,
  0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122,
])

export function isWinAnsiText(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || EXTRAS.has(c)) continue
    return false
  }
  return true
}
