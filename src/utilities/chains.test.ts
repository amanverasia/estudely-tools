import { unzipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { OpsClient } from '../job/ops-client'
import { maxText, maxZipTotal } from '../lib/file-limits'
import { checkedSteps, defaults, exportRecipe, type Kind, orderProblem, parseRecipe, presets, recipeLimit } from './chains-model'
import { runChain } from './chains-run'
import type { Run } from './types'

const marker = 'ESDY-LEAK-7f3a9c'
const pdf = new File([], `${marker}.pdf`)
const photo = new File([], `${marker}.png`)
const text = new File([`${marker} un-\nwrap\n\n${marker} unwrap\n\nNext\nline`], `${marker}.txt`)
const csv = new File(['name,quantity\n =1+2 , -3\n =1+2 ,-3\nB,5'], `${marker}.csv`, { type: 'text/csv' })
const steps = (...order: Kind[]) => order.map(defaults)
function task(...files: File[]): Run {
  return { files, signal: new AbortController().signal, text: '', progress: vi.fn(), detail: vi.fn(), note: vi.fn(), ops: new OpsClient() }
}

describe('Tool chains · compatibility', () => {
  it('preserves image batches, reduces mixed scans to one PDF and requires one document, table or text input for the corresponding steps', () => {
    expect(orderProblem(['resize-image', 'deskew', 'ocr', 'compress'], [photo, photo])).toBeUndefined()
    expect(orderProblem(['deskew', 'tables', 'clean-csv', 'chart', 'convert-image'], [pdf, photo])).toBeUndefined()
    expect(orderProblem(['tables'], [pdf, pdf])).toContain('one PDF')
    expect(orderProblem(['chart'], [csv, csv])).toContain('one UTF-8 CSV')
    expect(orderProblem(['unwrap'], [text, text])).toContain('one UTF-8 text file')
    expect(orderProblem(['resize-image'], [photo, pdf])).toContain('images')
    expect(orderProblem(['clean-csv'], [text])).toContain('CSV')
    expect(orderProblem(['zip'], Array(101).fill(photo))).toContain('100')
    expect(orderProblem(['zip'], [])).toContain('Select')
  })

  it('rejects incompatible sequences even without files and guards steps that could discard previous work', () => {
    expect(orderProblem(['pdf-to-text', 'chart'])).toContain('Step 2')
    expect(orderProblem(['tables', 'unwrap'])).toContain('Step 2')
    expect(orderProblem(['ocr', 'deskew'])).toContain('before OCR')
    expect(orderProblem(['zip', 'rename'])).toContain('last')
    expect(orderProblem(['convert-image', 'strip-exif'])).toContain('before converting')
    expect(orderProblem(['rename', 'compress'])).toContain('after editing')
    expect(orderProblem(['ocr', 'ocr'])).toContain('once')
  })

  it('blocks known size violations before reading; allows a shrinking step before a ZIP', () => {
    const huge = { name: 'x.jpg', type: 'image/jpeg', size: maxZipTotal + 1 } as File
    const large = { name: 'x.txt', type: 'text/plain', size: maxText + 1 } as File
    expect(orderProblem(['rename', 'zip'], [huge])).toContain('256 MiB')
    expect(orderProblem(['resize-image', 'zip'], [huge])).toBeUndefined()
    expect(orderProblem(['unwrap'], [large])).toContain('4 MiB')
  })
})

describe('Tool chains · recipe boundary', () => {
  const recipe = { version: 1, steps: steps('deskew', 'ocr', 'compress') }
  it('round trips each preset and non-default options without carrying in-memory file handles', () => {
    for (const [, order] of presets.filter(([, ids]) => ids.length)) {
      const plan = order.map(defaults)
      expect(parseRecipe(exportRecipe(plan))).toEqual(plan)
    }
    const edited = checkedSteps([{ kind: 'ocr', options: { existing: 'all', language: 'guj', orient: 'auto', review: false } }], [pdf])
    const content = exportRecipe(edited)
    expect(content).not.toContain(marker)
    expect(parseRecipe(content)).toEqual(edited)
  })

  it('rejects unknown IDs, unexpected fields at every depth and values outside the schema, without quoting them', () => {
    const ocr = defaults('ocr')
    const changed = (options: object) => ({ ...recipe, steps: [{ ...ocr, options: { ...ocr.options, ...options } }] })
    for (const value of [
      null, [], {}, { version: 2, steps: recipe.steps }, { ...recipe, filename: marker },
      { ...recipe, steps: [] }, { ...recipe, steps: [{ ...ocr, result: marker }] },
      { ...recipe, steps: [{ kind: '__proto__', options: {} }] },
      { ...recipe, steps: [{ kind: 'constructor', options: {} }] },
      { ...recipe, steps: [{ kind: marker, options: {} }] },
      { ...recipe, steps: [{ kind: 'ocr', options: {} }] },
      { ...recipe, steps: [{ kind: 'zip', options: { name: marker } }] },
      { ...recipe, steps: [{ kind: 'resize-image', options: { side: 7.1 } }] },
      { ...recipe, steps: [{ kind: 'resize-image', options: { side: 16385 } }] },
      { ...recipe, steps: [{ kind: 'resize-image', options: { side: '10' } }] },
      { ...recipe, steps: steps('ocr', 'deskew') }, { ...recipe, steps: steps('chart', 'clean-csv') },
      changed({ password: marker }), changed({ language: marker }), changed({ review: 'true' }),
    ]) {
      const parse = () => parseRecipe(JSON.stringify(value))
      expect(parse).toThrow()
      expect(parse).not.toThrow(marker)
    }
    expect(() => parseRecipe('{"version":1,"steps":[{"kind":"zip","options":{"__proto__":{}}}]}')).toThrow()
    expect(() => parseRecipe(`${marker}{`)).toThrow(/JSON/)
    expect(() => parseRecipe(' '.repeat(recipeLimit + 1))).toThrow(/16 KiB/)
    expect(() => exportRecipe([Object.assign(ocr, { text: marker })])).toThrow(/unexpected fields/)
  })
})

describe('Tool chains · local runner', () => {
  it('unwraps a synthetic extract, deduplicates paragraphs and passes the actual renamed bytes to ZIP', async () => {
    const ctx = task(text)
    const [out] = await runChain(ctx, steps('unwrap', 'unique-lines', 'rename', 'zip'))
    expect(out?.type).toBe('application/zip')
    const archive = unzipSync(new Uint8Array(await (out!.bytes as Blob).arrayBuffer()))
    expect(Object.keys(archive)).toEqual(['file-001.txt'])
    expect(new TextDecoder().decode(archive['file-001.txt'])).toBe(`${marker} unwrap\n\nNext line`)
    const status = vi.mocked(ctx.progress).mock.calls.map(([message]) => message)
    expect(status).toContain('Step 3 of 4: Rename files')
    expect(status.join(' ')).not.toContain(marker)
  })

  it('protects spreadsheet formulas, removes duplicates after trimming and uses settings from the imported recipe', async () => {
    const plan = parseRecipe(exportRecipe(steps('clean-csv', 'rename')))
    const last = plan.at(-1)!
    if (last.kind !== 'rename') throw new Error('Expected a rename step.')
    last.options.start = 19
    const [out] = await runChain(task(csv), parseRecipe(exportRecipe(plan)))
    expect(out?.name).toBe('file-019.csv')
    expect(await (out!.bytes as Blob).text()).toBe(`"name","quantity"\r\n"'=1+2","'-3"\r\n"B","5"\r\n`)
  })

  it('rechecks the entire plan before execution, then stops at the first failed or cancelled step', async () => {
    const ctx = task(text)
    await expect(runChain(ctx, steps('unwrap', 'chart'))).rejects.toThrow(/Step 2/)
    expect(ctx.progress).not.toHaveBeenCalled()
    const bad = task(new File(['wrong,columns\n' + marker], `${marker}.csv`))
    await expect(runChain(bad, steps('clean-csv', 'zip'))).rejects.toThrow(/Step 1 of 2: Clean CSV.*same number/)
    expect(vi.mocked(bad.progress).mock.calls).toHaveLength(1)
    const controller = new AbortController()
    const interrupted = { ...ctx, signal: controller.signal }
    const run = runChain(interrupted, steps('unwrap', 'unique-lines'), (_, completed) => { if (completed) controller.abort() })
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    expect(vi.mocked(ctx.progress).mock.calls).toHaveLength(1)
  })

  it('never exposes low-level errors, file names, or malformed UTF-8', async () => {
    const input = new File([marker], `${marker}.txt`)
    vi.spyOn(input, 'arrayBuffer').mockRejectedValue(new Error(marker))
    const failed = runChain(task(input), steps('unwrap'))
    await expect(failed).rejects.toThrow(/Step 1 of 1/)
    await expect(failed).rejects.not.toThrow(marker)
    const broken = new File([Uint8Array.of(255, 254, 0)], `${marker}.txt`)
    await expect(runChain(task(broken), steps('unwrap'))).rejects.toThrow(/UTF-8/)
  })
})
