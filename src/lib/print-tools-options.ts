import { ValidationError } from './errors'

// Shared by the forms, the spread preview and the worker. Keep pdf-lib out of this module.
export const MAX_PARTS = 500
export const MAX_OUTPUT_MIB = 256
export interface SizeOptions { maxKB: number }

export function splitByteLimit({ maxKB }: SizeOptions): number {
  const bytes = maxKB * 1024
  if (!Number.isInteger(maxKB) || maxKB < 1 || !Number.isSafeInteger(bytes))
    throw new ValidationError('Enter a whole number of KB, at least 1.')
  return bytes
}

export interface SpreadOptions {
  indices?: number[]
  position: number // percent from the displayed left edge
  gutterMm: number // total width hidden, centred on the split
  order: 'ltr' | 'rtl'
}

export function checkSpread(opts: SpreadOptions) {
  if (!Number.isFinite(opts.position) || opts.position < 1 || opts.position > 99)
    throw new ValidationError('Enter a split position from 1% to 99%.')
  if (!Number.isFinite(opts.gutterMm) || opts.gutterMm < 0)
    throw new ValidationError('Enter a gutter width of 0 mm or more.')
  if (opts.order !== 'ltr' && opts.order !== 'rtl') throw new ValidationError('Choose a reading order.')
}

/** Fractional cut edges in the displayed orientation. Width includes /UserUnit. */
export function spreadCuts(opts: SpreadOptions, widthPt: number, pageNumber: number) {
  const centre = opts.position / 100
  const half = opts.gutterMm * 72 / 25.4 / (2 * widthPt)
  const leftEnd = centre - half, rightStart = centre + half
  if (!(leftEnd > 0 && rightStart < 1))
    throw new ValidationError(`The gutter would hide one side of page ${pageNumber}. Use a narrower gutter or move the split.`)
  return { leftEnd, rightStart }
}

export const MAX_GRID_SIDE = 10
export interface SheetOptions {
  indices?: number[]
  cols: number
  rows: number
  paper: 'a4' | 'letter'
  orientation: 'portrait' | 'landscape'
}

export function checkSheet(opts: SheetOptions) {
  if (![opts.cols, opts.rows].every(n => Number.isInteger(n) && n >= 1 && n <= MAX_GRID_SIDE))
    throw new ValidationError(`Enter whole numbers from 1 to ${MAX_GRID_SIDE} for columns and rows.`)
  if (opts.paper !== 'a4' && opts.paper !== 'letter') throw new ValidationError('Choose A4 or US Letter paper.')
  if (opts.orientation !== 'portrait' && opts.orientation !== 'landscape') throw new ValidationError('Choose a sheet orientation.')
}
