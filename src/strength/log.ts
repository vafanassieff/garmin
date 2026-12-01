import { Option, Result, Schema } from 'effect'

import { type Instant, InstantSchema } from '../caffeine/intake.ts'
import { parisWall } from '../days.ts'
import type { strengthLog } from '../schema.ts'

import { EFFORTS, EQUIPMENT } from './loads.ts'

// The sessions done in the web app's session player, without I/O: one file per session in
// data/strength/log/YYYY/ (the source of truth, as every file of data/), named by the instant it
// started, its key; each set with its reps, load or seconds, how it felt, and what was asked. The
// strength_log table holds their sets for the SQL; the history and the next loads read it.
// The machines' settings (data/strength/machines.json): what the user notes of a machine (its seat,
// its pin) and the steps its load moves by, read on each request and never in SQLite.

const Text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const IntBetween = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }))
const Kg = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 500 }))

export const ExerciseId = Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,40}$/u))

export const LOG_SOURCES = ['program', 'home'] as const
export type LogSource = (typeof LOG_SOURCES)[number]

export const LoggedSetJson = Schema.Struct({
  exercise: ExerciseId,
  name: Text(80),
  // Its set (a circuit's round), 1-based
  set: IntBetween(1, 30),
  side: Schema.NullOr(Schema.Literals(['left', 'right'])),
  reps: Schema.NullOr(IntBetween(0, 300)),
  // Each hand's for dumbbells (see loads.ts)
  weight_kg: Schema.NullOr(Kg),
  seconds: Schema.NullOr(IntBetween(0, 3600)),
  effort: Schema.NullOr(Schema.Literals(EFFORTS)),
  // What was asked
  target_reps: Schema.NullOr(IntBetween(1, 300)),
  target_seconds: Schema.NullOr(IntBetween(1, 3600)),
  target_kg: Schema.NullOr(Kg),
  equipment: Schema.Literals(EQUIPMENT),
})
export type LoggedSet = typeof LoggedSetJson.Type

export const SessionLogJson = Schema.Struct({
  // When it started, its key
  time: InstantSchema,
  finished: InstantSchema,
  source: Schema.Literals(LOG_SOURCES),
  // The programme's session (A, B…) or the home session's id (chaise-jambes…)
  session: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,40}$/u)),
  title: Text(120),
  variant: Schema.NullOr(Schema.Literals(['gym', 'maison'])),
  sets: Schema.Array(LoggedSetJson).check(Schema.isMinLength(1), Schema.isMaxLength(400)),
  note: Schema.optionalKey(Text(500)),
}).check(Schema.makeFilter((log) => log.time <= log.finished || 'finished : après le début (time)'))
export type SessionLog = typeof SessionLogJson.Type

// Its file, relative to data/ (no ':' in a file name)
export const logPath = (time: Instant) =>
  `strength/log/${time.slice(0, 4)}/${time.replaceAll(':', '-')}.json`

export const decodeLog = Schema.decodeUnknownOption(SessionLogJson)

export type LogRow = typeof strengthLog.$inferSelect

// One file's rows, its day the Paris day it started; a file not named by its time is refused, so
// the key stays unique and every session can be deleted by its time
const rowsOf = (file: {
  readonly path: string
  readonly json: Option.Option<unknown>
}): Result.Result<Array<LogRow>, string> =>
  Option.match(Option.flatMap(file.json, decodeLog), {
    onNone: () => Result.fail('not a strength session'),
    onSome: (log) => {
      if (logPath(log.time) !== file.path) {
        return Result.fail(`not a strength session: its name is not its time (${log.time})`)
      }
      const day = parisWall(Date.parse(log.time)).day
      return Result.succeed(
        log.sets.map((set, idx) => ({
          session_time: log.time,
          idx,
          day,
          finished: log.finished,
          source: log.source,
          session: log.session,
          title: log.title,
          exercise: set.exercise,
          name: set.name,
          set_no: set.set,
          side: set.side,
          reps: set.reps,
          weight_kg: set.weight_kg,
          seconds: set.seconds,
          effort: set.effort,
          target_reps: set.target_reps,
          target_seconds: set.target_seconds,
          target_kg: set.target_kg,
          equipment: set.equipment,
        }))
      )
    },
  })

// The strength_log table from the session files read (the ingest's part without I/O), and why
// each refused file was
export const logRows = (
  files: ReadonlyArray<{ readonly path: string; readonly json: Option.Option<unknown> }>
) => {
  const outcomes = files.map((file) => [file.path, rowsOf(file)] as const)
  return {
    rows: outcomes.flatMap(([, outcome]) => (Result.isSuccess(outcome) ? outcome.success : [])),
    errors: new Map(
      outcomes.flatMap(([path, outcome]) =>
        Result.isFailure(outcome) ? [[path, outcome.failure] as const] : []
      )
    ),
  }
}

// --- The machines

export const MACHINES_PATH = 'strength/machines.json'

export const MachineJson = Schema.Struct({
  // "Siège 4, dossier 2, goupille au 7"
  note: Schema.NullOr(Text(200)),
  // The steps its load moves by, when not the equipment's (a stack of 7 kg plates)
  step_kg: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0.25, maximum: 25 }))),
})
export type Machine = typeof MachineJson.Type

export const MachinesJson = Schema.Record(ExerciseId, MachineJson)
export type Machines = typeof MachinesJson.Type

// --- Reading the rows back

export interface LoggedSession {
  readonly time: string
  readonly day: string
  readonly finished: string
  readonly source: LogSource
  readonly session: string
  readonly title: string
  readonly sets: ReadonlyArray<LogRow>
}

// The rows of strength_log as sessions, newest first, their sets in order
export const sessionsOf = (rows: ReadonlyArray<LogRow>): Array<LoggedSession> =>
  [...Map.groupBy(rows, (row) => row.session_time).values()]
    .map((sets) => {
      const ordered = sets.toSorted((a, b) => a.idx - b.idx)
      const [first] = ordered
      return {
        time: first?.session_time ?? '',
        day: first?.day ?? '',
        finished: first?.finished ?? '',
        source: first?.source ?? 'program',
        session: first?.session ?? '',
        title: first?.title ?? '',
        sets: ordered,
      }
    })
    .toSorted((a, b) => b.time.localeCompare(a.time))

// --- The logbook against the watch's history

// The key the history follows a logged exercise by: the programme exercise's exact Garmin key,
// the watch's sessions of it then on the same line; else its own
export const loggedKey = (exercise: string, exactKeys: ReadonlyMap<string, string>) =>
  exactKeys.get(exercise) ?? `JARVIS/${exercise.toUpperCase()}`

// The logged sessions as the history reads the watch's (history.ts): an activity each, with a
// negative id, its sets keyed by loggedKey. A day with a logged session drops the watch's sets of
// that day: what was typed in the player wins over what the watch counted.
export const mergeLogged = <
  Activity extends { readonly id: number; readonly day: string },
  Set extends { readonly activity_id: number },
>(
  watch: { readonly activities: ReadonlyArray<Activity>; readonly sets: ReadonlyArray<Set> },
  logged: ReadonlyArray<LoggedSession>,
  exactKeys: ReadonlyMap<string, string>
) => {
  const loggedDays = new Set(logged.map((session) => session.day))
  const kept = watch.activities.filter((activity) => !loggedDays.has(activity.day))
  const keptIds = new Set(kept.map((activity) => activity.id))
  const activities = logged.map((session, index) => ({
    id: -(index + 1),
    day: session.day,
    name: session.title,
    workout_name: session.source === 'program' ? `Renfo ${session.session}` : null,
    minutes: Math.max(
      0,
      Math.round((Date.parse(session.finished) - Date.parse(session.time)) / 600) / 100
    ),
  }))
  const sets = logged.flatMap((session, index) =>
    session.sets.map((row) => {
      const [category = null, exercise_name = null] = loggedKey(row.exercise, exactKeys).split('/')
      return {
        activity_id: -(index + 1),
        idx: row.idx,
        category,
        exercise_name,
        reps: row.reps,
        weight_kg: row.weight_kg,
        duration_s: row.seconds,
      }
    })
  )
  return {
    activities: [...kept, ...activities],
    watchSets: watch.sets.filter((set) => keptIds.has(set.activity_id)),
    loggedSets: sets,
  }
}

// One exercise's sessions, newest first, for its next load: the logbook's under its id, then the
// watch's under its exact Garmin key on the days the logbook has nothing of it
export const doneOf = (
  exercise: string,
  logged: ReadonlyArray<LoggedSession>,
  watch: ReadonlyArray<{
    readonly day: string
    readonly key: string | null
    readonly reps: number | null
    readonly weight_kg: number | null
    readonly duration_s: number | null
  }>,
  exactKey: string | null
) => {
  const fromLog = logged.flatMap((session) => {
    const sets = session.sets.filter((row) => row.exercise === exercise)
    return sets.length === 0
      ? []
      : [
          {
            day: session.day,
            sets: sets.map((row) => ({
              reps: row.reps,
              weight_kg: row.weight_kg,
              seconds: row.seconds,
              effort: row.effort,
            })),
          },
        ]
  })
  const days = new Set(fromLog.map((done) => done.day))
  const fromWatch =
    exactKey === null
      ? []
      : [
          ...Map.groupBy(
            watch.filter((set) => set.key === exactKey && !days.has(set.day)),
            (set) => set.day
          ).entries(),
        ].map(([day, sets]) => ({
          day,
          sets: sets.map((set) => ({
            reps: set.reps,
            weight_kg: set.weight_kg,
            seconds: set.duration_s === null ? null : Math.round(set.duration_s),
            effort: null,
          })),
        }))
  return [...fromLog, ...fromWatch].toSorted((a, b) => b.day.localeCompare(a.day))
}
