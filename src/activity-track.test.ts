import { describe, expect, it } from 'vitest'

import { activityTrack } from './activity-track.ts'
import type { Point } from './polyline.ts'
import type { SamplePoint } from './tools.ts'

// A route due north from 45° N: 0.009° of latitude is about 1001 m
const north = (steps: number, metres: number): Array<Point> =>
  Array.from({ length: steps + 1 }, (_, i) => [45 + (i * metres) / 111_195, 6] as const)

const sample = (t: number, distance: number | null, alt: number | null): SamplePoint => ({
  t,
  hr: null,
  speed: null,
  cadence: null,
  alt,
  distance,
  power: null,
})

describe('an activity’s track', () => {
  it('resamples the route every 25 m, stretched onto the watch’s distance, with its altitude and time', () => {
    // 990 m of route: clear of a 25 m step, whatever the last metre's rounding
    const route = north(4, 247.5)
    // The watch measured 1100 m over 6 minutes, climbing from 100 to 155 m
    const samples = Array.from({ length: 12 }, (_, i) => sample(i * 30, i * 100, 100 + i * 5))
    const mapped = activityTrack(route, samples)
    expect(mapped).not.toBeNull()
    const track = mapped?.track ?? []
    // 0 to 975 by 25, then the end
    expect(track).toHaveLength(41)
    const first = track[0]
    const last = track.at(-1)
    expect(first?.[0]).toBe(6)
    expect(first?.[1]).toBe(45)
    expect(first?.[3]).toBe(0)
    expect(first?.[4]).toBe(0)
    expect(last?.[3]).toBe(1100)
    expect(last?.[4]).toBe(330)
    // 500 m along the route is 500 × 1100 / 990 ≈ 556 m of the watch's, at 167 s
    expect(track[20]?.[3]).toBe(556)
    expect(track[20]?.[4]).toBe(167)
    // The altitude climbs all the way (smoothed: within the samples' range)
    for (const [i, point] of track.entries()) {
      expect(point[2]).toBeGreaterThanOrEqual(100)
      expect(point[2]).toBeLessThanOrEqual(155)
      if (i > 0) expect(point[2]).toBeGreaterThanOrEqual(track[i - 1]?.[2] ?? 0)
    }
    expect(mapped?.bounds[0]).toBe(6)
    expect(mapped?.bounds[1]).toBe(45)
    expect(mapped?.bounds[3]).toBeCloseTo(45 + 990 / 111_195, 6)
  })

  it('keeps the route’s own metres and no time when the samples have no distance', () => {
    const mapped = activityTrack(north(2, 100), [sample(0, null, 100), sample(60, null, 120)])
    const last = mapped?.track.at(-1)
    expect(last?.[3]).toBe(200)
    expect(last?.[4]).toBeNull()
    expect(last?.[2]).toBe(0)
  })

  it('has none without a route of two distinct points', () => {
    expect(activityTrack([], [])).toBeNull()
    expect(
      activityTrack(
        [
          [45, 6],
          [45, 6],
        ],
        []
      )
    ).toBeNull()
  })
})
