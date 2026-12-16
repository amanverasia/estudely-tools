import { beforeEach, describe, expect, it } from 'vitest'
import { clearPending, setPending, takePending } from './handoff'

const f = (n: string) => new File(['x'], n)
beforeEach(() => clearPending())

describe('handoff', () => {
  it('returns what was set, then clears', () => {
    const a = f('a.pdf')
    setPending([a])
    expect(takePending()).toEqual([a])
    expect(takePending()).toEqual([])
  })
  it('setPending replaces the previous slot', () => {
    setPending([f('a.pdf')]); const b = f('b.pdf'); setPending([b])
    expect(takePending()).toEqual([b])
  })
  it('clearPending empties the slot', () => {
    setPending([f('a.pdf')]); clearPending()
    expect(takePending()).toEqual([])
  })
  it('does not alias the caller array', () => {
    const arr = [f('a.pdf')]; setPending(arr); arr.length = 0
    expect(takePending()).toHaveLength(1)
  })
})
