import type { CompressOptions, CompressStats } from '../lib/pdf-compress'
import type { OcrPage } from '../lib/pdf-ocr'
import type { ImageInput, ImagesToPdfOptions } from '../lib/pdf-images'
import type { SafetyReport } from '../lib/pdf-safety'
import type { PageNumberOptions, WatermarkOptions } from '../lib/pdf-stamp'

type Extensions = typeof import('./extensions')
type ExtensionArgs = { [K in keyof Extensions]: Parameters<Extensions[K]> }
type ExtensionResults = { [K in keyof Extensions]: Awaited<ReturnType<Extensions[K]>> }

export interface OpArgs extends ExtensionArgs {
  pageCount: [input: Uint8Array]
  inspectPdf: [input: Uint8Array]
  readPdf: [input: Uint8Array]
  stripInfo: [input: Uint8Array]
  merge: [inputs: Uint8Array[]]
  selectPages: [input: Uint8Array, indices: number[]]
  splitPdf: [input: Uint8Array, groups: number[][]]
  rotatePages: [input: Uint8Array, indices: number[], by: 90 | 180 | 270]
  imagesToPdf: [images: ImageInput[], opts: ImagesToPdfOptions]
  watermark: [input: Uint8Array, opts: WatermarkOptions]
  addPageNumbers: [input: Uint8Array, opts: PageNumberOptions]
  encryptPdf: [input: Uint8Array, p: { userPassword: string; ownerPassword: string } & import('../lib/qpdf-ops').Restrictions]
  decryptPdf: [input: Uint8Array, password: string]
  compressImages: [input: Uint8Array, opts: CompressOptions]
  optimizePdf: [input: Uint8Array]
  repairPdf: [input: Uint8Array]
  addTextLayer: [input: Uint8Array, pages: OcrPage[]]
}
export interface OpResult extends ExtensionResults {
  pageCount: number; inspectPdf: SafetyReport; readPdf: { pageCount: number; safety: SafetyReport; bytes: Uint8Array }; stripInfo: Uint8Array; merge: Uint8Array; selectPages: Uint8Array; splitPdf: Uint8Array[]; rotatePages: Uint8Array
  imagesToPdf: Uint8Array; watermark: Uint8Array; addPageNumbers: Uint8Array; encryptPdf: Uint8Array; decryptPdf: Uint8Array
  compressImages: { bytes: Uint8Array; stats: CompressStats }; optimizePdf: Uint8Array; addTextLayer: Uint8Array
  repairPdf: { bytes: Uint8Array; warnings: boolean }
}
export type OpName = keyof OpArgs
// qpdfWasm: the engine's bytes, handed to a fresh worker so a run after Cancel never has to fetch them again (offline).
export type Req = { id: number; kind: 'warm'; parts: ('pdf' | 'qpdf')[]; qpdfWasm?: ArrayBuffer } | { id: number; kind: 'op'; op: OpName; args: unknown[] }
export type Res = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: { name: string; message: string } }
// Sent while a long job runs; it does not settle the request.
export type Progress = { id: number; progress: { done: number; total: number } }
// Sent once by the worker after it fetched the qpdf wasm; the client keeps it, because Cancel terminates the worker.
export type Note = { note: 'qpdf-wasm'; bytes: ArrayBuffer }
