import { describe, expect, it } from 'vitest'

import {
  adviseLoad,
  cueKg,
  type DoneExercise,
  type Effort,
  equipmentOf,
  type LoadInput,
  nextSetKg,
  reserveOf,
  setsSummary,
} from './loads.ts'

const input = (patch: Partial<LoadInput>): LoadInput => ({
  reps: 10,
  seconds: null,
  load: 'RPE 7 : 3 répétitions en réserve',
  per_side: false,
  equipment: 'machine',
  step_kg: 5,
  history: [],
  start_bw: null,
  body_kg: null,
  painful: false,
  ...patch,
})

// A set: its reps, its load, how it felt when said
type Done =
  | readonly [number | null, number | null]
  | readonly [number | null, number | null, Effort]

const session = (day: string, sets: ReadonlyArray<Done>): DoneExercise => ({
  day,
  sets: sets.map((set) => ({
    reps: set[0],
    weight_kg: set[1],
    seconds: null,
    effort: set[2] ?? null,
  })),
})

describe('the equipment', () => {
  it('is the programme’s, else the cue’s first word for one, else the Garmin key’s', () => {
    const key = (exercise_name: string) => ({ exercise_name })
    expect(equipmentOf({ equipment: 'barbell', load: 'RPE 7', garmin: null })).toBe('barbell')
    expect(equipmentOf({ load: 'Poulie ou élastique moyen', garmin: null })).toBe('cable')
    expect(equipmentOf({ load: 'Poids du corps puis sac à dos', garmin: null })).toBe('bodyweight')
    expect(equipmentOf({ load: 'Haltères 2×6–8 kg, marche de 20 cm', garmin: null })).toBe(
      'dumbbell'
    )
    expect(equipmentOf({ load: 'Machine assise, RPE 8', garmin: null })).toBe('machine')
    expect(
      equipmentOf({ load: 'RPE 8 : 2 en réserve', garmin: key('DUMBBELL_BULGARIAN_SPLIT_SQUAT') })
    ).toBe('dumbbell')
    // A leg curl key is the closest for a Nordic curl: it names no equipment
    expect(equipmentOf({ load: 'Descente freinée', garmin: key('LEG_CURL') })).toBe('bodyweight')
  })

  it('reads the cue’s kg and reps in reserve', () => {
    expect(cueKg('Haltère 8–12 kg, RPE 7')).toBe(8)
    expect(cueKg('Haltères 2×6–8 kg, marche de 20 cm')).toBe(6)
    expect(cueKg('Lest de cheville 1–2 kg')).toBe(1)
    expect(cueKg('Sac à dos de 12 kg')).toBe(12)
    expect(cueKg('RPE 8')).toBeNull()
    expect(reserveOf('RPE 7 : 3 répétitions en réserve')).toBe(3)
    expect(reserveOf('RPE 8 : 2 en réserve, plus lourd')).toBe(2)
    expect(reserveOf('RPE 8')).toBe(2)
    expect(reserveOf('RPE 9')).toBe(1)
    expect(reserveOf('Poids du corps')).toBe(2)
  })
})

describe('the next load', () => {
  it('starts from the cue’s kg, else a share of the body weight, else a test set', () => {
    expect(
      adviseLoad(input({ load: 'Haltère 8–12 kg, RPE 7', equipment: 'dumbbell' }))
    ).toMatchObject({ kg: 8, basis: 'cue', per_hand: true })
    expect(
      adviseLoad(input({ equipment: 'barbell', step_kg: 2.5, start_bw: 0.5, body_kg: 77.4 }))
    ).toMatchObject({ kg: 37.5, basis: 'start' })
    const test = adviseLoad(input({}))
    expect(test).toMatchObject({ kg: null, basis: 'test' })
    expect(test.why).toContain('13 fois')
  })

  it('steps up once every set reached the reps without a hard one', () => {
    const done = [
      session('2026-12-03', [
        [10, 40],
        [10, 40],
        [10, 40, 'right'],
      ]),
    ]
    const advice = adviseLoad(input({ history: done }))
    expect(advice).toMatchObject({ kg: 45, basis: 'up' })
    expect(advice.last).toEqual({ day: '2026-12-03', summary: '3 × 10 à 40 kg' })
    // The pain rule holds it
    expect(adviseLoad(input({ history: done, painful: true }))).toMatchObject({
      kg: 40,
      basis: 'hold',
    })
  })

  it('holds a set short or a hard one, steps down two reps short', () => {
    const held = adviseLoad(
      input({
        history: [
          session('d', [
            [10, 40],
            [9, 40],
            [10, 40],
          ]),
        ],
      })
    )
    expect(held).toMatchObject({ kg: 40, basis: 'hold' })
    const hard = adviseLoad(
      input({
        history: [
          session('d', [
            [10, 40],
            [10, 40, 'hard'],
          ]),
        ],
      })
    )
    expect(hard).toMatchObject({ kg: 40, basis: 'hold' })
    const down = adviseLoad(
      input({
        history: [
          session('d', [
            [10, 40],
            [8, 40],
            [7, 40],
          ]),
        ],
      })
    )
    expect(down).toMatchObject({ kg: 35, basis: 'down' })
    // Never under one step
    expect(
      adviseLoad(
        input({
          history: [
            session('d', [
              [4, 5],
              [3, 5],
            ]),
          ],
        })
      ).kg
    ).toBeGreaterThanOrEqual(5)
  })

  it('carries the load to new reps by the estimated 1RM and the cue’s reserve', () => {
    // 10 × 40 kg: 1RM 53.3 kg; 6 reps + 2 in reserve → 53.3 / (1 + 8/30) = 42.1 → 40
    const advice = adviseLoad(
      input({
        reps: 6,
        load: 'RPE 8',
        history: [
          session('d', [
            [10, 40],
            [10, 40],
          ]),
        ],
      })
    )
    expect(advice).toMatchObject({ kg: 40, basis: 'convert' })
  })

  it('follows the heaviest sets, and the user’s own step for the machine', () => {
    const done = [
      session('d', [
        [12, 30],
        [10, 35],
        [10, 35],
      ]),
    ]
    expect(adviseLoad(input({ history: done, step_kg: 2.5 }))).toMatchObject({
      kg: 37.5,
      basis: 'up',
    })
  })

  it('adds reps or seconds to an easy body-weight exercise', () => {
    const easy = adviseLoad(
      input({
        equipment: 'bodyweight',
        step_kg: null,
        reps: 12,
        history: [
          session('d', [
            [12, null, 'easy'],
            [12, null, 'easy'],
          ]),
        ],
      })
    )
    expect(easy).toMatchObject({ kg: null, reps: 14, basis: 'up' })
    const held = adviseLoad(
      input({
        equipment: 'bodyweight',
        step_kg: null,
        reps: null,
        seconds: 40,
        history: [
          {
            day: 'd',
            sets: [
              { reps: null, weight_kg: null, seconds: 40, effort: 'easy' },
              { reps: null, weight_kg: null, seconds: 40, effort: 'easy' },
            ],
          },
        ],
      })
    )
    expect(held).toMatchObject({ seconds: 50, basis: 'up' })
    expect(
      adviseLoad(input({ equipment: 'bodyweight', step_kg: null, load: 'Au poids du corps.' }))
    ).toMatchObject({ basis: 'bodyweight', why: 'Au poids du corps.' })
  })

  it('moves the next set’s load with how the last one went', () => {
    expect(nextSetKg(40, { reps: 10, effort: 'easy' }, 10, 5)).toBe(45)
    expect(nextSetKg(40, { reps: 10, effort: 'right' }, 10, 5)).toBe(40)
    expect(nextSetKg(40, { reps: 9, effort: 'hard' }, 10, 5)).toBe(35)
    expect(nextSetKg(40, { reps: 8, effort: null }, 10, 5)).toBe(35)
    expect(nextSetKg(40, { reps: 8, effort: null }, 10, null)).toBe(40)
  })

  it('says a session’s sets in words, a pair of sides once', () => {
    expect(
      setsSummary(
        [
          { reps: 10, weight_kg: 12, seconds: null, effort: null },
          { reps: 10, weight_kg: 12, seconds: null, effort: null },
          { reps: 8, weight_kg: 12, seconds: null, effort: null },
          { reps: 8, weight_kg: 12, seconds: null, effort: null },
        ],
        true
      )
    ).toBe('10 à 12 kg, 8 à 12 kg par côté')
    expect(
      setsSummary(
        [
          { reps: null, weight_kg: null, seconds: 45, effort: null },
          { reps: null, weight_kg: null, seconds: 45, effort: null },
          { reps: 10, weight_kg: 22.5, seconds: null, effort: null },
        ],
        false
      )
    ).toBe('2 × 45 s, 10 à 22,5 kg')
  })
})
