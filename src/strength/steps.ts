import { type Demo, drillDemo } from './demos.ts'
import type { Drill, HomeSession } from './home.ts'
import type { Prescribed } from './program.ts'

// A session as the player runs it, without I/O: one step per set and side (a warm-up or cool-down
// drill is one step), in the order done, each with the rest that follows it. The programme's
// sessions do every set of an exercise before the next; a home circuit does one set of each, round
// after round.

export type Block = 'warmup' | 'main' | 'cooldown'
export type StepSide = 'left' | 'right'

export interface Step {
  // Unique in the session
  readonly key: string
  readonly block: Block
  readonly exercise: string
  readonly name: string
  readonly cue: string
  // 1-based; a drill's is 1 of 1
  readonly set: number
  readonly sets: number
  // A circuit's round, else null
  readonly round: number | null
  readonly side: StepSide | null
  readonly reps: number | null
  readonly seconds: number | null
  readonly tempo: string | null
  // The rest after it, seconds
  readonly rest_s: number
  // A set of the work, its reps and load written in the logbook; a drill is not
  readonly logged: boolean
  // A drill's animation (a set's is its exercise's)
  readonly demo: Demo | null
}

// From one side to the other: the time to turn round
export const SIDE_SWITCH_S = 10
// From a drill to the next
const DRILL_SWITCH_S = 5

// The programme's sessions start with the gym's warm-up: the bike or the rower, then the moves
export const GYM_WARMUP: ReadonlyArray<Drill> = [
  {
    name: 'Vélo, rameur ou elliptique, facile',
    cue: 'Cinq minutes à parler sans peine, de quoi monter en température.',
    seconds: 300,
    per_side: false,
  },
  {
    name: 'Squats au poids du corps',
    cue: 'Une dizaine, lents, l’amplitude qui grandit.',
    seconds: 45,
    per_side: false,
  },
  {
    name: 'Fentes avant alternées',
    cue: 'Lentes, le genou arrière frôle le sol, le buste droit.',
    seconds: 45,
    per_side: false,
  },
  {
    name: 'Montées sur pointes',
    cue: 'Deux pieds, souple sur les chevilles.',
    seconds: 30,
    per_side: false,
  },
]

const sidesOf = (perSide: boolean): ReadonlyArray<StepSide | null> =>
  perSide ? ['left', 'right'] : [null]

const drillSteps = (block: Block, drills: ReadonlyArray<Drill>): Array<Step> =>
  drills.flatMap((drill, index) =>
    sidesOf(drill.per_side).map((side): Step => ({
      key: `${block}-${index}${side === null ? '' : `-${side}`}`,
      block,
      exercise: `${block}-${index}`,
      name: drill.name,
      cue: drill.cue,
      set: 1,
      sets: 1,
      round: null,
      side,
      reps: null,
      seconds: drill.seconds,
      tempo: null,
      rest_s: DRILL_SWITCH_S,
      logged: false,
      demo: drillDemo(drill.name),
    }))
  )

type Work = Pick<
  Prescribed,
  'id' | 'name' | 'cue' | 'sets' | 'reps' | 'seconds' | 'per_side' | 'tempo' | 'rest_s'
>

const workSteps = (exercise: Work, set: number, round: number | null, rest: number) =>
  sidesOf(exercise.per_side).map((side): Step => ({
    key: `${exercise.id}-${round ?? 0}-${set}${side === null ? '' : `-${side}`}`,
    block: 'main',
    exercise: exercise.id,
    name: exercise.name,
    cue: exercise.cue,
    set,
    sets: exercise.sets,
    round,
    side,
    reps: exercise.reps,
    seconds: exercise.seconds,
    tempo: exercise.tempo,
    rest_s: side === 'left' ? SIDE_SWITCH_S : rest,
    logged: true,
    demo: null,
  }))

// The last step before a block ends rests only as long as the turn to the next one
const closed = (steps: Array<Step>, rest: number): Array<Step> => {
  const last = steps.at(-1)
  if (last !== undefined) steps[steps.length - 1] = { ...last, rest_s: rest }
  return steps
}

// A programme's session: the gym's warm-up, then each exercise set after set
export const programSteps = (exercises: ReadonlyArray<Work>, warmup = GYM_WARMUP) => [
  ...closed(drillSteps('warmup', warmup), 30),
  ...closed(
    exercises.flatMap((exercise) =>
      Array.from({ length: exercise.sets }, (_, index) =>
        workSteps(exercise, index + 1, null, exercise.rest_s)
      ).flat()
    ),
    0
  ),
]

// A home session: its warm-up, its work (sets or rounds), its cool-down
export const homeSteps = (session: HomeSession): Array<Step> => {
  const work =
    session.format === 'circuit'
      ? Array.from({ length: session.rounds }, (_, round) =>
          session.exercises.flatMap((exercise, index) =>
            workSteps(
              { ...exercise, sets: session.rounds },
              round + 1,
              round + 1,
              index === session.exercises.length - 1 ? session.round_rest_s : exercise.rest_s
            )
          )
        ).flat()
      : session.exercises.flatMap((exercise) =>
          Array.from({ length: exercise.sets }, (_, index) =>
            workSteps(exercise, index + 1, null, exercise.rest_s)
          ).flat()
        )
  return [
    ...closed(drillSteps('warmup', session.warmup), 30),
    ...closed(work, session.cooldown.length > 0 ? 30 : 0),
    ...closed(drillSteps('cooldown', session.cooldown), 0),
  ]
}

// A rep's seconds from its tempo ("3-0-3": 6 s), 3 s without one
const repSeconds = (tempo: string | null) => {
  const parts = tempo?.split('-').map(Number) ?? []
  const sum = parts.reduce((total, part) => total + (Number.isFinite(part) ? part : 0), 0)
  return sum > 0 ? sum : 3
}

// The whole session's minutes: the work at its tempo, the holds, the rests
export const sessionMinutes = (steps: ReadonlyArray<Step>) =>
  Math.round(
    steps.reduce(
      (total, step) =>
        total +
        (step.seconds ?? (step.reps ?? 0) * repSeconds(step.tempo)) +
        step.rest_s +
        (step.logged ? 5 : 0),
      0
    ) / 60
  )
