import { describe, expect, it } from 'vitest'

import { BODY, lengthOf, type Move, MOVES, poseAt, reach, segmentsOf, type Vec } from './moves.ts'

const length = (a: Vec | undefined, b: Vec | undefined) =>
  a === undefined || b === undefined ? Number.NaN : Math.hypot(b[0] - a[0], b[1] - a[1])

describe('the drawn moves', () => {
  it('reach a point with a limb bent to the side asked, and go straight past their length', () => {
    const [upper, lower] = reach([0, 0], [0, -0.6], 0.44, 0.43, 1)
    // A knee in front of a hip above its ankle
    expect(Math.cos((upper * Math.PI) / 180)).toBeGreaterThan(0)
    const [a, b] = reach([0, 0], [0, -2], 0.44, 0.43, 1)
    expect(a).toBeCloseTo(-90, 0)
    expect(b).toBeCloseTo(-90, 0)
    expect(Number.isFinite(lower)).toBe(true)
  })

  it('keep their segments’ lengths in every pose, between the poses too', () => {
    for (const [id, move] of Object.entries(MOVES) as Array<[string, Move]>) {
      expect(move.keys[0]?.at, id).toBe(0)
      expect(lengthOf(move), id).toBeGreaterThan(0.3)
      for (const [i, key] of move.keys.entries()) {
        if (i > 0) expect(key.at, id).toBeGreaterThanOrEqual(move.keys[i - 1]?.at ?? 0)
      }
      for (let t = 0; t < lengthOf(move); t += 0.37) {
        const s = segmentsOf(poseAt(move, t), move.view)
        for (const leg of [s.legs.near, s.legs.far]) {
          expect(length(leg[0], leg[1]), `${id} thigh at ${t}`).toBeCloseTo(BODY.thigh, 3)
          expect(length(leg[1], leg[2]), `${id} shin at ${t}`).toBeCloseTo(BODY.shin, 3)
        }
        for (const arm of [s.arms.near, s.arms.far]) {
          expect(length(arm[0], arm[1]), `${id} upper arm at ${t}`).toBeCloseTo(BODY.upperArm, 3)
          expect(length(arm[1], arm[2]), `${id} forearm at ${t}`).toBeCloseTo(BODY.forearm, 3)
        }
        // In profile, nothing goes through the floor
        if (move.view === 'side') {
          const lowest = Math.min(
            ...[...s.legs.near, ...s.legs.far, ...s.arms.near, ...s.arms.far].map(([, y]) => y)
          )
          expect(lowest, `${id} at ${t}`).toBeGreaterThan(-0.08)
        }
      }
    }
  })

  it('plant a foot that stays where it is between two poses', () => {
    const move = MOVES.step_down
    const ankles = [0, 1, 2, 3, 4].map(
      (t) => segmentsOf(poseAt(move, t), move.view).legs.near[2] ?? [0, 0]
    )
    for (const [x, y] of ankles) {
      expect(x).toBeCloseTo(0, 2)
      expect(y).toBeCloseTo(0.28, 2)
    }
  })
})
