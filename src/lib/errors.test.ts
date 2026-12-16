import { describe, expect, it } from 'vitest'
import { MissingResourceError, EncryptedPdfError, OcrError, OcrLoadError, ValidationError, userMessage } from './errors'

describe('userMessage', () => {
  it('passes validation messages through', () => expect(userMessage(new ValidationError('Pick a page.'))).toBe('Pick a page.'))
  it('maps by name so worker-serialised errors work', () => {
    expect(userMessage({ name: 'EncryptedPdfError', message: 'x' })).toMatch(/Remove password/)
    expect(userMessage(new EncryptedPdfError('secret.pdf'))).not.toMatch(/secret/)
  })
  it('has a dedicated message for a pdf.js resource that did not load', () => {
    expect(userMessage(new MissingResourceError('x'))).toMatch(/needs a resource that wasn’t loaded before you went offline/)
    expect(userMessage({ name: 'MissingResourceError', message: 'x' })).not.toMatch(/Something went wrong/)
  })
  it('has OCR messages that never echo the engine’s text', () => {
    expect(userMessage(new OcrLoadError('ESDY-LEAK-7f3a9c'))).toMatch(/text-recognition files didn’t load/)
    expect(userMessage(new OcrError('ESDY-LEAK-7f3a9c'))).toMatch(/^Text recognition failed/)
    expect(userMessage(new OcrError('ESDY-LEAK-7f3a9c'))).not.toMatch(/ESDY/)
  })
  it('a crashed worker gets the memory advice, not the generic message', () => {
    expect(userMessage({ name: 'WorkerCrashedError', message: 'worker crashed' })).toMatch(/ran out of memory/)
  })
  it('a worker that never started is a loading problem, not a memory one', () => {
    expect(userMessage({ name: 'WorkerStartError', message: 'worker crashed' })).toMatch(/files didn’t load/)
  })
  it('never echoes unknown error text (could contain document data)', () => {
    expect(userMessage(new Error('ESDY-LEAK-7f3a9c'))).not.toMatch(/ESDY/)
  })
})
