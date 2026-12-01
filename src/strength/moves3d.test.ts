import { describe, expect, it } from 'vitest'

import { BODY, lengthOf, type Move, MOVES, poseAt } from './moves.ts'
import { fixedShapes, joints3, movingShapes, viewOf } from './moves3d.ts'

const distance = (a: ReadonlyArray<number> | undefined, b: ReadonlyArray<number> | undefined) =>
  a === undefined || b === undefined
    ? Number.NaN
    : Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0), (b[2] ?? 0) - (a[2] ?? 0))

describe('the moves in three dimensions', () => {
  it('keep the limbs’ lengths in space, the two sides apart, every view', () => {
    for (const [id, move] of Object.entries(MOVES) as Array<[string, Move]>) {
      for (let t = 0; t < lengthOf(move); t += 0.5) {
        const j = joints3(poseAt(move, t), move.view)
        for (const leg of [j.legs.near, j.legs.far]) {
          expect(distance(leg.points[0], leg.points[1]), id).toBeCloseTo(BODY.thigh, 3)
          expect(distance(leg.points[1], leg.points[2]), id).toBeCloseTo(BODY.shin, 3)
        }
        for (const arm of [j.arms.near, j.arms.far]) {
          expect(distance(arm.points[0], arm.points[1]), id).toBeCloseTo(BODY.upperArm, 3)
        }
        // The two shoulders apart, the figure's left one way
        expect(distance(j.shoulders.near, j.shoulders.far), id).toBeGreaterThan(0.3)
        expect(movingShapes(move, j).length, id).toBeLessThanOrEqual(2)
      }
    }
  })

  it('stand the camera outside the move, looking at it', () => {
    for (const [id, move] of Object.entries(MOVES) as Array<[string, Move]>) {
      const view = viewOf(move)
      expect(view.position.every(Number.isFinite), id).toBe(true)
      expect(distance(view.position, view.target), id).toBeGreaterThan(1.5)
      expect(distance(view.position, view.target), id).toBeLessThan(15)
      for (const shape of fixedShapes(move)) {
        if (shape.kind === 'box') {
          for (const axis of [0, 1, 2]) {
            expect(shape.max[axis] ?? 0, id).toBeGreaterThanOrEqual(shape.min[axis] ?? 0)
          }
        }
      }
    }
  })
})
