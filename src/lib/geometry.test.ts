import { describe, expect, it } from 'vitest'
import { effectiveBox, toUserSpace, visualSize } from './geometry'

const box = { x: 0, y: 0, width: 200, height: 100 }
describe('geometry', () => {
  it('visualSize swaps for 90/270', () => {
    expect(visualSize(box, 0)).toEqual([200, 100])
    expect(visualSize(box, 90)).toEqual([100, 200])
  })
  it('maps visual bottom-left to the right user-space corner for each rotation', () => {
    expect(toUserSpace(box, 0, 0, 0)).toEqual([0, 0])
    expect(toUserSpace(box, 90, 0, 0)).toEqual([200, 0])
    expect(toUserSpace(box, 180, 0, 0)).toEqual([200, 100])
    expect(toUserSpace(box, 270, 0, 0)).toEqual([0, 100])
  })
  it('honours a non-zero box origin', () => {
    expect(toUserSpace({ x: 10, y: 20, width: 200, height: 100 }, 0, 5, 5)).toEqual([15, 25])
  })
})

describe('effectiveBox', () => {
  const media = { x: 0, y: 0, width: 100, height: 100 }
  it('clips, and falls back on degenerate or disjoint crops', () => {
    expect(effectiveBox({ x: -10, y: 20, width: 300, height: 50 }, media)).toEqual({ x: 0, y: 20, width: 100, height: 50 })
    expect(effectiveBox({ x: 0, y: 0, width: 0, height: 10 }, media)).toEqual(media)
    expect(effectiveBox({ x: 500, y: 0, width: 10, height: 10 }, media)).toEqual(media)
    expect(effectiveBox({ x: NaN, y: 0, width: 10, height: 10 }, media)).toEqual(media)
  })
})
