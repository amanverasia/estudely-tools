// Watermark colours as plain 0..1 RGB, shared by the vector-text path
// (pdf-stamp.ts, via pdf-lib's rgb()) and the image path (stamp-image.ts).
// No imports on purpose: the main thread loads this without pdf-lib.
export type StampColor = 'gray' | 'red' | 'blue' | 'ink'
export const STAMP_RGB: Record<StampColor, readonly [number, number, number]> = {
  gray: [0.45, 0.45, 0.45],
  red: [0.76, 0.25, 0.05],
  blue: [0.17, 0.3, 0.49],
  ink: [0.1, 0.1, 0.1], // page numbers
}
