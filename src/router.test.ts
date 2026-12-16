import { describe, expect, it } from 'vitest'
import { parseRoute } from './router'
describe('parseRoute', () => {
  it('maps hashes to views', () => {
    expect(parseRoute('')).toEqual({ name: 'home' })
    expect(parseRoute('#/')).toEqual({ name: 'home' })
    expect(parseRoute('#/about')).toEqual({ name: 'about' })
    expect(parseRoute('#/merge')).toEqual({ name: 'tool', id: 'merge' })
    expect(parseRoute('#/nope')).toEqual({ name: 'notfound' })
  })
  it('ignores case and a trailing slash, but not extra path parts', () => {
    expect(parseRoute('#/Merge')).toEqual({ name: 'tool', id: 'merge' })
    expect(parseRoute('#/merge/')).toEqual({ name: 'tool', id: 'merge' })
    expect(parseRoute('#/ABOUT/')).toEqual({ name: 'about' })
    expect(parseRoute('#/merge/anything')).toEqual({ name: 'notfound' })
  })
  it('ignores query and fragment parts', () => {
    expect(parseRoute('#/merge?x=1')).toEqual({ name: 'tool', id: 'merge' })
  })
})
