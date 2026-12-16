import { expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { compareFolders, folderReport, indexFolder } from './folders-compare'

const marker = 'ESDY-LEAK-7f3a9c'
const job = () => ({ signal: new AbortController().signal, progress: vi.fn() })
function item(path: string, text = '', lastModified = 0) {
  const file = new File([text], path.split('/').pop()!, { lastModified })
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

it('compares nested paths independently of the picker roots, preserving case and repeated leaf names', async () => {
  const a = indexFolder([
    item('left/empty'), item('left/a/nested/test', 'abc'), item('left/b/test', 'same'), item('left/Name'),
    item('left/smaller', 'large'),
  ])
  const b = indexFolder([
    item('right/name'), item('right/empty'), item('right/b/test', 'same', 1000), item('right/a/nested/test', 'xyz'),
    item('right/smaller', 'x'),
  ])
  const rows = await compareFolders(a, b, 'verify', job())
  expect(rows.map(row => [row.path, row.status])).toEqual([
    ['Name', 'removed'], ['a/nested/test', 'modified'], ['b/test', 'verified'], ['empty', 'verified'],
    ['name', 'added'], ['smaller', 'modified'],
  ])
  expect(rows[0]!.revised).toBeNull()
  expect(rows[2]!.revised).toEqual({ bytes: 4, modifiedUtc: '1970-01-01T00:00:01.000Z' })
  expect(rows[4]!.original).toBeNull()
})

it('never reads contents or claims a verified match during a size-only check', async () => {
  const a = item('root/test', 'aa'), b = item('root/test', 'bb')
  const slice = vi.spyOn(a, 'slice'), read = vi.spyOn(b, 'arrayBuffer')
  const rows = await compareFolders(indexFolder([a, item('root/empty')]), indexFolder([b, item('root/empty')]), 'quick', job())
  expect(rows.map(row => row.status)).toEqual(['same-size', 'same-size'])
  expect(slice).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  expect(folderReport('quick', rows)).toContain('unverified')
})

it('compares bounded chunks and stops before the next read on cancellation', async () => {
  const prefix = 'x'.repeat(MiB)
  const first = item('root/file', `${prefix}a`)
  const a = indexFolder([first]), b = indexFolder([item('root/file', `${prefix}b`)])
  const slice = vi.spyOn(first, 'slice')
  expect((await compareFolders(a, b, 'verify', job()))[0]!.status).toBe('modified')
  expect(slice.mock.calls).toEqual([[0, MiB], [MiB, MiB + 1]])
  slice.mockClear()
  const controller = new AbortController()
  await expect(compareFolders(a, b, 'verify', {
    signal: controller.signal, progress: (_, done) => { if (done) controller.abort() },
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(slice).toHaveBeenCalledOnce()
})

it('rejects missing, malformed, ambiguous or excessive input instead of dropping entries', async () => {
  const file = item(`root/${marker}`)
  for (const files of [[], [new File([], marker)], [file, file], [file, item(`other/${marker}`)],
    [item('root/../file')], [item('/absolute/path')], [item(`root/${'x'.repeat(4096)}`)], Array<File>(5001).fill(file)]) {
    const attempt = () => indexFolder(files)
    expect(attempt).toThrow(ValidationError)
    expect(attempt).not.toThrow(marker)
  }
  Object.defineProperty(file, 'size', { value: 512 * MiB + 1 })
  const read = vi.spyOn(file, 'slice')
  const a = indexFolder([file])
  await expect(compareFolders(a, a, 'verify', job())).rejects.toThrow('512 MiB')
  expect((await compareFolders(a, a, 'quick', job()))[0]!.status).toBe('same-size')
  expect(read).not.toHaveBeenCalled()
})

it('keeps names and file read failures out of messages and progress', async () => {
  const file = item(`root/${marker}`, 'x')
  vi.spyOn(file, 'slice').mockImplementation(() => { throw new Error(marker) })
  const a = indexFolder([file])
  const ctx = job()
  const result = compareFolders(a, a, 'verify', ctx)
  await expect(result).rejects.toThrow(ValidationError)
  await expect(result).rejects.not.toThrow(marker)
  expect(JSON.stringify(ctx.progress.mock.calls)).not.toContain(marker)
})

it('writes inert, reversible relative paths without including the root names or contents', async () => {
  const name = `=SUM(1,2)\n\t<test>\u202e"file`
  const a = indexFolder([item(`${marker}/${name}`, marker)])
  const report = folderReport('verify', await compareFolders(a, a, 'verify', job()))
  expect(report).not.toContain(marker)
  expect(report).not.toMatch(/[<>\u202e]/)
  expect(JSON.parse(report).files[0].path).toBe(name)
})
