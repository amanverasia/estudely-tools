import type Tesseract from 'tesseract.js'
import { OcrError, OcrLoadError } from './errors'

// Browser-only wrapper around tesseract.js. Every file it needs is served by
// this site (copied into dist/ocr/ by scripts/copy-ocr-assets.mjs), and every
// path is set explicitly so tesseract.js never falls back to its CDN defaults
// (which are also rewritten to a dead same-origin path at build time):
//   workerPath  /ocr/worker.min.js        the tesseract.js worker script
//   corePath    /ocr/core/                Tesseract compiled to wasm (LSTM-only builds)
//   langPath    /ocr/lang/                {eng,hin,guj}.traineddata.gz (tessdata_best, integer)
// workerBlobURL: false starts the worker from its own URL (worker-src 'self';
// a blob: worker would need a CSP exception). cacheMethod: 'none' keeps the
// language data out of IndexedDB, so the page still stores nothing.
export const OCR_PATHS = { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core/', langPath: '/ocr/lang/' } as const

export type OcrLanguage = 'eng' | 'hin' | 'guj'
type Engine = Tesseract.Worker
let engine: { language: OcrLanguage; ready: Promise<Engine> } | null = null
let onProgress: ((p: number) => void) | null = null

async function start(language: OcrLanguage): Promise<Engine> {
  let lib: typeof Tesseract
  try { lib = (await import('tesseract.js/dist/tesseract.esm.min.js')).default } catch { throw new OcrLoadError('module') }
  // tesseract.js reports a failed language/initialise step only through
  // errorHandler (without one it throws an uncaught error, and createWorker's
  // promise never settles), so the handler fails the start explicitly.
  let starting = true
  try {
    return await new Promise<Engine>((resolve, reject) => {
      lib.createWorker(language, lib.OEM.LSTM_ONLY, {
        ...OCR_PATHS,
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
        logger: m => { if (m.status === 'recognizing text') onProgress?.(m.progress) },
        // After start-up, failed jobs reject their own promises (see recognise()).
        errorHandler: () => { if (starting) reject(new Error('start')) },
      }).then(resolve, reject)
    })
  } catch { throw new OcrLoadError('engine') } finally { starting = false }
}

/** Serialise language changes, including a change while the initial worker is
 * loading. Tesseract keeps previously loaded models in this worker's memory,
 * so switching back also works after going offline. */
export function ocrEngine(language: OcrLanguage = 'eng'): Promise<Engine> {
  // Tesseract interpolates the language in a URL. Only our model names may reach it.
  if (language !== 'eng' && language !== 'hin' && language !== 'guj') return Promise.reject(new OcrLoadError('language'))
  if (engine?.language === language) return engine.ready
  const session = engine
  const ready = session ? session.ready.then(async w => {
    if (engine !== session) return w // disposed; stopOcrEngine will terminate it
    try {
      await w.reinitialize(language)
      return w
    } catch {
      // Tesseract marks a model loaded even if the download failed. A retry
      // needs a fresh worker, or it can try to use the missing data again.
      await w.terminate().catch(() => {})
      throw new OcrLoadError('language')
    }
  }, () => {
    if (engine !== session) throw new OcrLoadError('engine')
    return start(language)
  }) : start(language)
  if (session) {
    session.language = language
    session.ready = ready
  } else engine = { language, ready }
  ready.catch(() => { if (engine?.ready === ready) engine = null })
  return ready
}

/** Stops the engine and frees its memory (used when the person leaves the OCR tool). */
export function stopOcrEngine(): void {
  const p = engine?.ready
  engine = null
  onProgress = null
  p?.then(w => w.terminate()).catch(() => {})
}

/**
 * Recognises one page image. Only the block tree is requested; the plain-text
 * and hOCR outputs are not needed. `progress` gets 0..1 for this page.
 */
export async function recognise(w: Engine, image: Blob, dpi: number, progress?: (p: number) => void) {
  const mine = progress ?? null
  onProgress = mine
  try {
    await w.setParameters({ user_defined_dpi: String(dpi) })
    const res = await w.recognize(image, {}, { blocks: true, text: false })
    return res.data.blocks
  } catch (e) {
    throw new OcrError(e instanceof Error ? e.name : 'recognize')
  } finally { if (onProgress === mine) onProgress = null } // a page abandoned by Cancel must not clear a newer run's callback
}
