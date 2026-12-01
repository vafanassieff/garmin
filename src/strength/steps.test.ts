import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { HOME_SESSIONS, homeSession } from './home.ts'
import { ExerciseId } from './log.ts'
import { DEFAULT_PROGRAM, sessionPlan } from './program.ts'
import { GYM_WARMUP, homeSteps, programSteps, SIDE_SWITCH_S, sessionMinutes } from './steps.ts'
import { MODEL_MUSCLES_AND_TENDONS } from './structures.ts'

const isExerciseId = Schema.is(ExerciseId)

describe('a programme session for the player', () => {
  it('warms up, then does every set of an exercise, each side, before the next', () => {
    const plan = sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'gym')
    if (plan === null) throw new Error('no session A in the build')
    const steps = programSteps(plan.exercises)
    const warmup = steps.filter((step) => step.block === 'warmup')
    expect(warmup).toHaveLength(GYM_WARMUP.length)
    expect(warmup.every((step) => !step.logged)).toBe(true)
    const work = steps.filter((step) => step.block === 'main')
    // Split squat: 4 × 6 per side in the build
    const split = work.filter((step) => step.exercise === 'split_squat')
    expect(split.map((step) => [step.set, step.side, step.rest_s])).toEqual([
      [1, 'left', SIDE_SWITCH_S],
      [1, 'right', 120],
      [2, 'left', SIDE_SWITCH_S],
      [2, 'right', 120],
      [3, 'left', SIDE_SWITCH_S],
      [3, 'right', 120],
      [4, 'left', SIDE_SWITCH_S],
      [4, 'right', 120],
    ])
    expect(split[0]).toMatchObject({ reps: 6, tempo: '3-0-3', logged: true, sets: 4 })
    expect(work.at(-1)?.rest_s).toBe(0)
    expect(new Set(steps.map((step) => step.key)).size).toBe(steps.length)
    expect(sessionMinutes(steps)).toBeGreaterThan(25)
    expect(sessionMinutes(steps)).toBeLessThan(75)
  })
})

describe('the home sessions', () => {
  it('need a chair at most, and each runs through its warm-up, work and stretches', () => {
    expect(HOME_SESSIONS.map((session) => session.id)).toEqual([
      'chaise-jambes',
      'chaise-hanches',
      'chaise-express',
      'chaise-haut',
      'mobilite',
    ])
    for (const session of HOME_SESSIONS) {
      const steps = homeSteps(session)
      expect(new Set(steps.map((step) => step.key)).size).toBe(steps.length)
      expect(steps.at(-1)?.rest_s).toBe(0)
      expect(sessionMinutes(steps), session.id).toBeGreaterThanOrEqual(8)
      expect(sessionMinutes(steps), session.id).toBeLessThanOrEqual(50)
      const blocks = steps.map((step) => step.block)
      // In order: warm-up, work, stretches
      expect(blocks).toEqual(
        blocks.toSorted(
          (a, b) =>
            ['warmup', 'main', 'cooldown'].indexOf(a) - ['warmup', 'main', 'cooldown'].indexOf(b)
        )
      )
      for (const exercise of session.exercises) {
        expect(isExerciseId(exercise.id), exercise.id).toBe(true)
        expect((exercise.reps === null) !== (exercise.seconds === null), exercise.id).toBe(true)
        for (const id of [...exercise.primary, ...exercise.secondary]) {
          expect(MODEL_MUSCLES_AND_TENDONS, id).toContain(id)
        }
      }
    }
  })

  it('keeps one movement under one id, so its logbook and next load follow it everywhere', () => {
    const byId = new Map<string, string>()
    for (const exercise of HOME_SESSIONS.flatMap((session) => session.exercises)) {
      const known = byId.get(exercise.id)
      if (known !== undefined) expect(exercise.name).toBe(known)
      byId.set(exercise.id, exercise.name)
    }
    // The programme's own movements keep the programme's ids
    expect(byId.has('dead_bug')).toBe(true)
    expect(DEFAULT_PROGRAM.exercises.map((exercise) => exercise.id)).toContain('dead_bug')
  })

  it('runs a circuit round after round, the long rest between rounds', () => {
    const circuit = homeSession('chaise-express')
    if (circuit === null) throw new Error('no circuit')
    const work = homeSteps(circuit).filter((step) => step.block === 'main')
    const firstRound = work.filter((step) => step.round === 1)
    expect(firstRound[0]?.exercise).toBe('chair_squat')
    expect(firstRound.at(-1)?.rest_s).toBe(circuit.round_rest_s)
    expect(work.filter((step) => step.exercise === 'chair_squat').map((s) => s.round)).toEqual([
      1, 2, 3,
    ])
    // The last set of the last round rests only the turn to the stretches
    expect(work.at(-1)?.rest_s).toBe(30)
  })
})
