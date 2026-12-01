import { expect, layer } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { describe, it } from 'vitest'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, json } from '../../test/garmin.ts'

import { DemoMedia, demoFile, demoResponse, orderClips, rangeOf } from './demo-media.ts'
import { DEMOS, DRILL_DEMOS, demoOf, drillDemo, isAnimated } from './demos.ts'
import { runId } from './dose.ts'
import { HOME_SESSIONS } from './home.ts'
import { isMove } from './moves.ts'
import { DEFAULT_PROGRAM, sessionPlan } from './program.ts'
import { GYM_WARMUP } from './steps.ts'

describe('the demonstrations', () => {
  it('show every exercise of the programme, at the gym and at home, and of the home sessions', () => {
    const ids = [
      ...['gym', 'maison'].flatMap((variant) =>
        ['A', 'B'].flatMap(
          (id) =>
            sessionPlan(
              DEFAULT_PROGRAM,
              id,
              '2026-12-10',
              variant as 'gym' | 'maison'
            )?.exercises.map((exercise) => runId(exercise)) ?? []
        )
      ),
      ...HOME_SESSIONS.flatMap((session) => session.exercises.map((exercise) => exercise.id)),
    ]
    expect(ids.filter((id) => !Object.hasOwn(DEMOS, id))).toEqual([])
    for (const [id, demo] of Object.entries(DEMOS)) {
      // Garmin's animation, else the app's own drawing: never only a search
      if (demo.key === null) expect(demo.move === null ? null : isMove(demo.move), id).toBe(true)
      else expect(isAnimated(demo.key), id).toBe(true)
    }
  })

  it('show every warm-up and stretch too, all but the bike', () => {
    const drills = [
      ...GYM_WARMUP,
      ...HOME_SESSIONS.flatMap((session) => [...session.warmup, ...session.cooldown]),
    ]
    expect(
      drills.filter((drill) => drillDemo(drill.name) === null).map((drill) => drill.name)
    ).toEqual(['Vélo, rameur ou elliptique, facile'])
    for (const demo of Object.values(DRILL_DEMOS)) {
      expect(demo.key === null ? demo.move !== null : isAnimated(demo.key)).toBe(true)
    }
  })

  it('falls back to the exercise’s own Garmin key when animated, else a search for its name', () => {
    expect(demoOf('new_one', 'Pompes', { category: 'PUSH_UP', exercise_name: 'PUSH_UP' })).toEqual({
      key: 'PUSH_UP/PUSH_UP',
      move: null,
      note: null,
      search: '',
    })
    expect(demoOf('new_one', 'Fente', { category: 'LUNGE', exercise_name: 'NOPE' })).toEqual({
      key: null,
      move: null,
      note: null,
      search: 'Fente exercice',
    })
    expect(demoOf('dead_bug', 'Dead bug', null).move).toBe('dead_bug')
  })
})

describe('the animations’ files', () => {
  it('serve only an animated exercise’s five clips, never another path', () => {
    expect(demoFile('PUSH_UP/PUSH_UP/0.mp4')).toEqual({
      key: 'PUSH_UP/PUSH_UP',
      clip: 0,
      kind: 'mp4',
    })
    expect(demoFile('PLANK/SIDE_PLANK/4.jpg')).toEqual({
      key: 'PLANK/SIDE_PLANK',
      clip: 4,
      kind: 'jpg',
    })
    for (const bad of [
      'PUSH_UP/PUSH_UP/5.mp4',
      'PUSH_UP/NOT_ANIMATED/0.mp4',
      '../PUSH_UP/0.mp4',
      'PUSH_UP/PUSH_UP/0.gif',
      'PUSH_UP/PUSH_UP/detail.json',
      'push_up/push_up/0.mp4',
    ]) {
      expect(demoFile(bad), bad).toBeNull()
    }
  })

  it('puts the side view first', () => {
    const clip = (letter: string) => ({
      thumbnail: `/msn-workout/Strength/S_1-${letter}2.jpg`,
      video: `/msn-workout/Strength/S_1-${letter}2.mp4`,
    })
    expect(orderClips([clip('A'), clip('B'), clip('C'), clip('E')]).map((c) => c.video)).toEqual([
      clip('C').video,
      clip('A').video,
      clip('B').video,
      clip('E').video,
    ])
    expect(orderClips([clip('A'), clip('B')])).toEqual([clip('A'), clip('B')])
  })

  it('answers the ranges a video element asks', () => {
    expect(rangeOf(null, 100)).toBeNull()
    expect(rangeOf('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
    expect(rangeOf('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(rangeOf('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(rangeOf('bytes=50-500', 100)).toEqual({ start: 50, end: 99 })
    expect(rangeOf('bytes=200-', 100)).toBe('unsatisfiable')
    const bytes = Uint8Array.from({ length: 100 }, (_, i) => i)
    const partial = demoResponse(Option.some({ bytes, type: 'video/mp4' }), 'bytes=10-19')
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 10-19/100')
    expect(demoResponse(Option.some({ bytes, type: 'video/mp4' }), null).status).toBe(200)
    expect(demoResponse(Option.none(), null).status).toBe(404)
  })
})

// A made-up Garmin: the push-up's detail page with three clips, each clip's bytes its own path
const garmin = fakeGarmin(({ url }) => {
  if (url.pathname === '/web-data/exercises/fr-FR/PUSH_UP/PUSH_UP.json') {
    return json({
      exerciseName: 'PUSH_UP',
      videos: ['A', 'C', 'E'].map((letter) => ({
        thumbnail: `/msn-workout/Strength/S_026-${letter}2.jpg`,
        video: `/msn-workout/Strength/S_026-${letter}2.mp4`,
      })),
    })
  }
  if (url.hostname === 'connectvideo.garmin.com') return new Response(url.pathname)
  return new Response('Not found', { status: 404 })
})

layer(testLayer(DemoMedia.layer, garmin.layer))('DemoMedia', (it) => {
  it.effect('fetches an animation once, the side view first, then serves it from data/', () =>
    Effect.gen(function* () {
      const media = yield* DemoMedia
      const text = (found: Option.Option<{ readonly bytes: Uint8Array }>) =>
        Option.map(found, ({ bytes }) => new TextDecoder().decode(bytes))
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 0, 'mp4'))).toEqual(
        Option.some('/msn-workout/Strength/S_026-C2.mp4')
      )
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 1, 'jpg'))).toEqual(
        Option.some('/msn-workout/Strength/S_026-A2.jpg')
      )
      const asked = garmin.log.length
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 0, 'mp4'))).toEqual(
        Option.some('/msn-workout/Strength/S_026-C2.mp4')
      )
      expect(garmin.log.length).toBe(asked)
      // No fourth clip; an exercise Garmin cannot find
      expect(yield* media.file('PUSH_UP/PUSH_UP', 3, 'mp4')).toEqual(Option.none())
      expect(yield* media.file('PLANK/PLANK', 0, 'mp4')).toEqual(Option.none())
      // A generic client name, nothing of the user's
      expect(garmin.log.every((request) => request.headers['user-agent'] === 'Jarvis/1.0')).toBe(
        true
      )
    })
  )
})
