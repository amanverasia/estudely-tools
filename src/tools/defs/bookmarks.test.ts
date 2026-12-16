// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import { type EditableBookmarks, readEditableBookmarks, writeBookmarks } from '../../lib/bookmark-editor'
import { LEAK_MARKER, makePdf, makeRichPdf } from '../../test/fixtures'
import type { ToolCtx } from '../types'
import bookmarks from './bookmarks'

afterEach(() => document.body.replaceChildren())

function open(bytes: Uint8Array, read = readEditableBookmarks) {
  const controller = new AbortController()
  const run = vi.fn((op: string, args: Parameters<typeof writeBookmarks>) =>
    op === 'readEditableBookmarks' ? read(args[0]) : writeBookmarks(...args))
  const ctx: ToolCtx = {
    files: [{ id: '1', name: 'three-pages.pdf', type: 'application/pdf', size: bytes.length, bytes, pageCount: 3 }],
    signal: controller.signal, ops: { run } as unknown as OpsClient, progress: vi.fn(), warn: vi.fn(),
  }
  const form = bookmarks.form(ctx)
  const el = form.el
  document.body.append(el)
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => b.textContent === name)!
  const input = (label: string) => [...el.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement
  const fill = (label: string, value: string) => {
    const field = input(label)
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const select = (index: number) => el.querySelectorAll<HTMLElement>('[role="option"]')[index]!.click()
  const ready = () => vi.waitFor(() => expect(button('Add bookmark')?.disabled).toBe(false))
  return { controller, form, el, ctx, run, ready, button, input, fill, select }
}

describe('bookmark editor', () => {
  it('starts empty, focuses invalid fields, and saves only valid page bookmarks through the worker', async () => {
    const { form, ctx, run, ready, button, input, fill, el } = open(await makePdf())
    expect(() => form.read()).toThrow(/Reading/)
    await ready()
    expect(() => form.read()).toThrow(/Add a bookmark/)
    button('Add bookmark').click()
    expect(document.activeElement).toBe(input('Bookmark title'))
    expect(() => form.read()).toThrow(/title/)
    const title = `<img src="${LEAK_MARKER}">`
    fill('Bookmark title', title)
    expect(el.querySelector('img')).toBeNull()
    fill('Target page', '4')
    expect(() => form.read()).toThrow(/page/)
    expect(document.activeElement).toBe(input('Target page'))
    fill('Target page', '3')
    const [out] = await bookmarks.run(ctx, form.read())
    expect(out!.name).toBe('three-pages-bookmarks.pdf')
    expect((await readEditableBookmarks(out!.bytes as Uint8Array)).entries).toEqual([{ title, page: 3, level: 0 }])
    expect(run.mock.calls.map(([name]) => name)).toEqual(['readEditableBookmarks', 'writeBookmarks'])
  })

  it('inserts children and siblings at the selected level without absorbing later branches', async () => {
    const { form, ready, button, fill, select } = open(await makeRichPdf())
    await ready()
    button('Add bookmark').click()
    fill('Bookmark title', 'Next chapter')
    select(0)
    button('Add child').click()
    fill('Bookmark title', 'First section')
    button('Add bookmark').click()
    fill('Bookmark title', 'Second section')
    expect(form.read()?.map(({ title, level }) => [title, level])).toEqual([
      ['Chapter', 0], ['First section', 1], ['Second section', 1], ['Next chapter', 0],
    ])
  })

  it('moves nested branches as units, leaves siblings behind on outdent and promotes children on removal', async () => {
    const entries = [
      { title: 'A', page: 1, level: 0 }, { title: 'B', page: 2, level: 1 }, { title: 'C', page: 2, level: 2 },
      { title: 'D', page: 3, level: 1 }, { title: 'E', page: 3, level: 0 },
    ]
    const { form, ready, button, input, select, el, fill } = open(await writeBookmarks(await makePdf(), entries))
    await ready()
    const click = (name: string) => button(name).click()
    expect(button('Move up').disabled).toBe(true)
    expect(button('Indent').disabled).toBe(true)
    click('Move down')
    expect(form.read()).toEqual([entries[4], ...entries.slice(0, 4)])
    click('Move up')
    const first = el.querySelector<HTMLElement>('[role="option"]')!
    first.focus()
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(el.querySelectorAll('[role="option"]')[1])
    expect(input('Bookmark title').value).toBe('B')
    click('Outdent')
    expect(form.read()).toEqual([entries[0], entries[3], { ...entries[1], level: 0 }, { ...entries[2], level: 1 }, entries[4]])
    click('Indent')
    fill('Bookmark title', 'Renamed')
    select(0)
    click('Remove bookmark')
    expect(form.read()).toEqual([
      { ...entries[3], level: 0 }, { title: 'Renamed', page: 2, level: 0 }, { ...entries[2], level: 1 }, entries[4],
    ])
  })

  it('keeps untouched outlines verbatim and requires an explicit, reversible choice to clear all', async () => {
    const src = await makeRichPdf()
    const { form, ctx, ready, button, input, run } = open(src)
    await ready()
    expect(input('Bookmark title').value).toBe('Chapter')
    const [original] = await bookmarks.run(ctx, form.read())
    expect(original!.bytes).toEqual(src)
    expect(run).toHaveBeenCalledTimes(1)
    const clear = input('Clear all bookmarks')
    clear.click()
    expect(form.read()).toEqual([])
    clear.click()
    expect(input('Bookmark title').value).toBe('Chapter')
    button('Remove bookmark').click()
    expect(() => form.read()).toThrow(/Clear all bookmarks/)
    clear.click()
    const [out] = await bookmarks.run(ctx, form.read())
    expect((await readEditableBookmarks(out!.bytes as Uint8Array)).hasOutline).toBe(false)
  })

  it('requires a local page for an external action and explicit replacement of an incomplete outline', async () => {
    const info: EditableBookmarks = {
      hasOutline: true, incomplete: true,
      entries: [{ title: 'Link', page: null, level: 0 }, { title: 'Child', page: 2, level: 1 }],
    }
    const { form, el, ready, fill, input } = open(await makePdf(), async () => info)
    await ready()
    expect(el.textContent).toMatch(/external/i)
    expect(input('Target page').value).toBe('')
    expect(() => form.read()).toThrow(/page/)
    fill('Target page', '1')
    expect(() => form.read()).toThrow(/incomplete/i)
    input('Replace the incomplete outline with the bookmarks shown').click()
    expect(form.read()).toEqual([{ title: 'Link', page: 1, level: 0 }, info.entries[1]])
  })

  it('does not expose a failed reader’s error or attach a late result after Clear', async () => {
    const bytes = await makePdf()
    const failed = open(bytes, async () => { throw new Error(LEAK_MARKER) })
    await vi.waitFor(() => expect(failed.el.textContent).toMatch(/could not be read/))
    expect(failed.el.textContent).not.toContain(LEAK_MARKER)
    expect(() => failed.form.read()).toThrow(/could not be read/)
    const late = open(bytes, async () => ({ entries: [{ title: LEAK_MARKER, page: 1, level: 0 }], hasOutline: true, incomplete: false }))
    late.controller.abort()
    await Promise.resolve()
    expect(late.el.textContent).not.toContain(LEAK_MARKER)
    expect(late.button('Add bookmark')).toBeUndefined()
  })
})
