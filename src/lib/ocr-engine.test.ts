import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ocrEngine, stopOcrEngine, type OcrLanguage } from './ocr-engine'
import { OcrLoadError } from './errors'

const createWorker = vi.hoisted(() => vi.fn())
vi.mock('tesseract.js/dist/tesseract.esm.min.js', () => ({ default: { OEM: { LSTM_ONLY: 1 }, createWorker } }))

const worker = { reinitialize: vi.fn(), terminate: vi.fn() }
beforeEach(() => {
  worker.reinitialize.mockReset().mockResolvedValue({})
  worker.terminate.mockReset().mockResolvedValue({})
  createWorker.mockReset().mockResolvedValue(worker)
})
afterEach(stopOcrEngine)

describe('OCR language selection', () => {
  it('uses one local-only worker, waiting for each model before the next switch', async () => {
    let finishHindi!: () => void
    worker.reinitialize.mockReturnValueOnce(new Promise<void>(resolve => { finishHindi = resolve }))
    const english = ocrEngine()
    const hindi = ocrEngine('hin')
    const gujarati = ocrEngine('guj')
    expect(ocrEngine('guj')).toBe(gujarati)
    await english
    expect(createWorker).toHaveBeenCalledWith('eng', 1, expect.objectContaining({
      workerPath: '/ocr/worker.min.js', corePath: '/ocr/core/', langPath: '/ocr/lang/',
      workerBlobURL: false, cacheMethod: 'none', gzip: true,
    }))
    expect(worker.reinitialize.mock.calls).toEqual([['hin']])
    finishHindi()
    await Promise.all([hindi, gujarati])
    await ocrEngine()
    expect(worker.reinitialize.mock.calls).toEqual([['hin'], ['guj'], ['eng']])
    expect(createWorker).toHaveBeenCalledOnce()
  })

  it('fails closed on a missing model, then retries with a fresh worker and the requested language', async () => {
    await ocrEngine()
    worker.reinitialize.mockRejectedValueOnce(new Error('failed to load model'))
    await expect(ocrEngine('hin')).rejects.toBeInstanceOf(OcrLoadError)
    expect(worker.terminate).toHaveBeenCalledOnce()
    await ocrEngine('hin')
    expect(createWorker.mock.calls.map(c => c[0])).toEqual(['eng', 'hin'])
  })

  it('loads a queued choice even if the initial warm-up failed', async () => {
    createWorker.mockRejectedValueOnce(new Error('offline'))
    const initial = ocrEngine()
    const selected = ocrEngine('guj')
    await expect(initial).rejects.toBeInstanceOf(OcrLoadError)
    await expect(selected).resolves.toBe(worker)
    expect(createWorker.mock.calls.map(c => c[0])).toEqual(['eng', 'guj'])
  })

  it('does not start a queued language download after leaving the tool', async () => {
    const initial = ocrEngine()
    const selected = ocrEngine('guj')
    stopOcrEngine()
    await Promise.all([initial, selected])
    expect(worker.reinitialize).not.toHaveBeenCalled()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('never builds a model URL from a non-allowlisted value', async () => {
    await expect(ocrEngine('other' as OcrLanguage)).rejects.toBeInstanceOf(OcrLoadError)
    expect(createWorker).not.toHaveBeenCalled()
  })
})
