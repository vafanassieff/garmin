import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, layer } from '@effect/vitest'
import { Effect, Exit, Layer } from 'effect'

import { dataDir, rows, sql, testLayer } from '../../test/fixtures.ts'
import { Anatomy } from '../anatomy/anatomy.ts'
import type { Instant } from '../caffeine/intake.ts'
import { Storage } from '../ingest.ts'

import type { SessionLog } from './log.ts'
import { Logbook } from './logbook.ts'
import { Strength } from './strength.ts'

const TestLayer = testLayer(
  Strength.layer.pipe(
    Layer.provideMerge(Logbook.layer),
    Layer.provideMerge(Anatomy.layer),
    Layer.provideMerge(Storage)
  )
)

const files = Effect.map(dataDir, (root) => {
  const directory = join(root, 'strength', 'log', '1969')
  return existsSync(directory) ? readdirSync(directory).toSorted() : []
})

// The test clock: frozen at 1970-01-01T00:00:00Z
const session = (time: string): SessionLog => ({
  time: time as Instant,
  finished: '1969-12-31T23:50:00.000Z' as Instant,
  source: 'home',
  session: 'chaise-jambes',
  title: 'Jambes de coureur',
  variant: null,
  sets: [
    {
      exercise: 'wall_sit',
      name: 'Chaise contre le mur (isométrique)',
      set: 1,
      side: null,
      reps: null,
      weight_kg: null,
      seconds: 45,
      effort: 'right',
      target_reps: null,
      target_seconds: 45,
      target_kg: null,
      equipment: 'bodyweight',
    },
  ],
})

layer(TestLayer)('Logbook', (it) => {
  it.effect(
    'writes each session to its own file, ingests its sets, and deletes it by its time',
    () =>
      Effect.gen(function* () {
        const logbook = yield* Logbook
        // A session in the future is refused, nothing written
        const ahead = yield* logbook
          .save({
            ...session('1970-01-01T01:00:00.000Z'),
            finished: '1970-01-01T01:30:00.000Z' as Instant,
          })
          .pipe(Effect.exit)
        expect(Exit.isFailure(ahead)).toBe(true)

        const first = yield* logbook.save(session('1969-12-31T23:10:00.000Z'))
        // The same instant: the next millisecond, never over the first
        const second = yield* logbook.save(session('1969-12-31T23:10:00.000Z'))
        expect(second.time).toBe('1969-12-31T23:10:00.001Z')
        expect(yield* files).toEqual([
          '1969-12-31T23-10-00.000Z.json',
          '1969-12-31T23-10-00.001Z.json',
        ])
        expect(
          yield* rows(
            sql`SELECT session_time, day, exercise, seconds, effort FROM strength_log ORDER BY session_time`
          )
        ).toEqual([
          {
            session_time: first.time,
            day: '1970-01-01',
            exercise: 'wall_sit',
            seconds: 45,
            effort: 'right',
          },
          {
            session_time: second.time,
            day: '1970-01-01',
            exercise: 'wall_sit',
            seconds: 45,
            effort: 'right',
          },
        ])

        // The page sees it: in the logbook, and in the home session's next hold
        const view = yield* Strength.use((strength) => strength.view('maison'))
        expect(view.logged.map((logged) => logged.title)).toEqual([
          'Jambes de coureur',
          'Jambes de coureur',
        ])
        expect(view.history.total).toBe(2)
        const run = yield* Strength.use((strength) =>
          strength.run('home', 'chaise-jambes', 'maison')
        )
        expect(run?.exercises['wall_sit']?.advice.last).toEqual({
          day: '1970-01-01',
          summary: '45 s',
        })
        expect(yield* Strength.use((strength) => strength.run('home', 'nope', 'maison'))).toBeNull()

        yield* logbook.remove(first.time)
        expect(yield* files).toEqual(['1969-12-31T23-10-00.001Z.json'])
        expect(yield* rows(sql`SELECT count(*) AS n FROM strength_log`)).toEqual([{ n: 1 }])
        expect(Exit.isFailure(yield* logbook.remove(first.time).pipe(Effect.exit))).toBe(true)
      })
  )

  it.effect('keeps a machine’s settings, and forgets them when emptied', () =>
    Effect.gen(function* () {
      const logbook = yield* Logbook
      expect(yield* logbook.machines).toEqual({})
      yield* logbook.setMachine('calf_raise_bent', { note: 'Siège 4', step_kg: 2.5 })
      yield* logbook.setMachine('split_squat', { note: null, step_kg: 1 })
      expect(yield* logbook.machines).toEqual({
        calf_raise_bent: { note: 'Siège 4', step_kg: 2.5 },
        split_squat: { note: null, step_kg: 1 },
      })
      // The player's next load takes the machine's own step
      const run = yield* Strength.use((strength) => strength.run('program', 'A', 'gym'))
      expect(run?.exercises['calf_raise_bent']?.advice.step_kg).toBe(2.5)
      expect(run?.exercises['calf_raise_bent']?.machine?.note).toBe('Siège 4')
      yield* logbook.setMachine('calf_raise_bent', { note: null, step_kg: null })
      expect(yield* logbook.machines).toEqual({ split_squat: { note: null, step_kg: 1 } })
    })
  )
})
