import { describe, expect, it } from 'vitest'

import { minuteIndexAt, pointAtTime } from './track-time.ts'

const track = [
  [6, 45, 100, 0, 0],
  [6, 45, 101, 25, 10],
  [6, 45, 102, 50, 95],
  [6, 45, 103, 75, 200],
] as const

describe('the map and the charts on one cursor', () => {
  it('finds the point nearest a time', () => {
    expect(pointAtTime(track, 0)).toBe(0)
    expect(pointAtTime(track, 60)).toBe(2)
    expect(pointAtTime(track, 1000)).toBe(3)
    expect(pointAtTime([[6, 45, 100, 0, null]], 30)).toBeNull()
  })

  it('gives a point’s minute among the charts’ minutes', () => {
    // Charts from minute 0, four of them
    expect(minuteIndexAt(track, 2, 0, 4)).toBe(1)
    expect(minuteIndexAt(track, 3, 0, 4)).toBe(3)
    // Charts from minute 1: the first point is before them
    expect(minuteIndexAt(track, 0, 1, 3)).toBeNull()
    expect(minuteIndexAt(track, 3, 0, 3)).toBeNull()
    expect(minuteIndexAt([[6, 45, 100, 0, null]], 0, 0, 3)).toBeNull()
    expect(minuteIndexAt(track, 9, 0, 4)).toBeNull()
  })
})
