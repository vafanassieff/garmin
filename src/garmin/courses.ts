import { join, sep } from 'node:path'

import { Config, Context, Effect, FileSystem, Layer, Option, Result, Schema } from 'effect'

import { plausible } from '../races/course.ts'
import { parseGpx } from '../races/gpx.ts'
import { MAX_GPX_BYTES } from '../races/race.ts'

import { type ApiFailure, GarminApi } from './api.ts'
import {
  type CourseActivity,
  coursePayload,
  courseCapableIds,
  DEVICE_MESSAGES,
  elevationsKept,
  gpxPathOf,
  type ListedCourse,
  listedCourses,
  messageRequest,
  PRIVATE,
  queuedFor,
  trackOf,
} from './course-builder.ts'
import type { WriteRequest } from './workouts.ts'

// The courses on the user's watch: Garmin Connect's courses, created from a GPX of data/ (private,
// with the GPX's own altitudes) and sent to each watch that takes courses, the way Connect's "send
// to device" does it (a device message: the watch fetches the course's FIT at its next sync).
// Like the workouts: a dry run sends nothing, a delete names the exact course, read back from
// Garmin, and a write is never retried.

export class CourseError extends Schema.TaggedError<CourseError>()('CourseError', {
  message: Schema.String,
}) {}

const COURSE = '/course-service/course'
const DEVICES = '/device-service/deviceregistration/devices'
const OWNED = '/web-gateway/course/owner/'

const Id = Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))
const Saved = Schema.Struct({ courseId: Id })
const Course = Schema.Struct({
  courseId: Id,
  courseName: Schema.String,
  rulePK: Schema.optional(Schema.NullOr(Schema.Number)),
  elevationSource: Schema.optional(Schema.NullOr(Schema.Number)),
  geoPoints: Schema.optional(
    Schema.NullOr(
      Schema.Array(Schema.Struct({ elevation: Schema.optional(Schema.NullOr(Schema.Number)) }))
    )
  ),
})
const decode =
  <S extends Schema.Decoder<unknown>>(schema: S) =>
  (value: unknown) =>
    Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value))

const failed = (error: ApiFailure) => new CourseError({ message: error.message })

// The lead of a failure after the save: what already happened
const createdNote = (id: number, name: string, sent: ReadonlyArray<number>) =>
  `Course ${id} "${name}" was created${sent.length > 0 ? ` and sent to ${sent.join(', ')}` : ''}`

export class GarminCourses extends Context.Service<
  GarminCourses,
  {
    // A private course from a GPX of data/ (or a race's), sent to each watch that takes courses
    readonly create: (input: {
      readonly gpx: string
      readonly name: string
      readonly activity: CourseActivity
      readonly dry_run?: boolean | undefined
    }) => Effect.Effect<unknown, CourseError>
    // The account's courses, newest first
    readonly list: Effect.Effect<ReadonlyArray<ListedCourse>, CourseError>
    // One course deleted: its id and exact name, checked against Garmin first
    readonly remove: (options: {
      readonly course_id: number
      readonly name: string
      readonly dry_run?: boolean | undefined
    }) => Effect.Effect<unknown, CourseError>
  }
>()('garmin/GarminCourses') {
  static readonly layer = Layer.effect(
    GarminCourses,
    Effect.gen(function* () {
      const api = yield* GarminApi
      const fs = yield* FileSystem.FileSystem
      const dataDir = yield* Config.String('DATA_DIR')

      const send = ({ method, path, body }: WriteRequest) =>
        api.write(method, path, body).pipe(Effect.mapError(failed))

      // A GPX of data/ (relative to it) as a track: its real path inside data/ (a symlink out is
      // refused), read once checked
      const readGpx = Effect.fnUntraced(
        function* (relative: string) {
          const shown = `data/${relative}`
          const root = yield* fs.realPath(dataDir)
          const real = yield* fs.realPath(join(dataDir, relative))
          if (!real.startsWith(root + sep)) {
            return yield* new CourseError({ message: `${shown} is outside data/.` })
          }
          if (Number((yield* fs.stat(real)).size) > MAX_GPX_BYTES) {
            return yield* new CourseError({
              message: `${shown}: over ${MAX_GPX_BYTES / 1024 / 1024} MB, not a course.`,
            })
          }
          const fixes = Result.flatMap(parseGpx(yield* fs.readFileString(real)), plausible)
          const track = Result.isSuccess(fixes) ? trackOf(fixes.success) : undefined
          if (track === undefined) {
            const why = Result.isFailure(fixes) ? fixes.failure : 'less than 2 points'
            return yield* new CourseError({ message: `${shown}: ${why}` })
          }
          return track
        },
        (effect, relative) =>
          Effect.catchTag(effect, 'PlatformError', (error) =>
            Effect.fail(
              new CourseError({
                message:
                  error.reason._tag === 'NotFound'
                    ? `No file data/${relative}.`
                    : `data/${relative}: ${error.message}`,
              })
            )
          )
      )

      const capableDevices = api
        .json(DEVICES)
        .pipe(Effect.map(courseCapableIds), Effect.mapError(failed))

      const courseById = (id: number) =>
        api.json(`${COURSE}/${id}`).pipe(
          Effect.mapError((error) =>
            error._tag === 'GarminError' && error.status === 404
              ? new CourseError({ message: `No course ${id}.` })
              : failed(error)
          ),
          Effect.flatMap((json) => {
            const course = decode(Course)(json)
            return course === undefined
              ? Effect.fail(new CourseError({ message: `No course ${id}.` }))
              : Effect.succeed(course)
          })
        )

      const queued = (courseId: number) =>
        api.json(DEVICE_MESSAGES).pipe(
          Effect.map((answer) => queuedFor(answer, courseId)),
          Effect.mapError(failed)
        )

      const list = api.json(OWNED).pipe(Effect.map(listedCourses), Effect.mapError(failed))

      const create = Effect.fn('GarminCourses.create')(function* (input: {
        readonly gpx: string
        readonly name: string
        readonly activity: CourseActivity
        readonly dry_run?: boolean | undefined
      }) {
        const where = gpxPathOf(input.gpx)
        if (Result.isFailure(where)) return yield* new CourseError({ message: where.failure })
        const fixes = yield* readGpx(where.success)
        const name = input.name
        const same = (yield* list).filter((course) => course.name === name)
        if (same.length > 0) {
          return yield* new CourseError({
            message: `A course named "${name}" is already on Garmin Connect (${same.map((course) => course.course_id).join(', ')}): delete it first, or pick another name.`,
          })
        }
        const payload = coursePayload(fixes, input)
        const deviceIds = yield* capableDevices
        const save: WriteRequest = { method: 'POST', path: COURSE, body: payload }
        const fromGpx = fixes.filter((fix) => fix.ele !== null).length
        const withAltitude = payload.geoPoints.filter((point) => point.elevation !== null).length
        const summary = {
          name,
          gpx: `data/${where.success}`,
          activity: input.activity,
          points: fixes.length,
          distance_m: Math.round(payload.distanceMeter),
          elevations: { from_gpx: fromGpx, filled: withAltitude - fromGpx },
          devices: deviceIds,
        }
        if (input.dry_run === true) {
          return {
            dry_run: true,
            ...summary,
            requests: [
              save,
              ...deviceIds.map((device) =>
                messageRequest({ courseId: '<courseId>', courseName: name }, device)
              ),
            ],
          }
        }
        const saved = decode(Saved)(yield* send(save))
        if (saved === undefined) {
          return yield* new CourseError({ message: 'Garmin answered the save without a courseId.' })
        }
        const id = saved.courseId
        yield* Effect.forEach(deviceIds, (device, i) =>
          send(messageRequest({ courseId: id, courseName: name }, device)).pipe(
            Effect.mapError(
              (error) =>
                new CourseError({
                  message: `${createdNote(id, name, deviceIds.slice(0, i))}, but sending it to ${device} failed: ${error.message}`,
                })
            )
          )
        )
        const [back, queuedNow] = yield* Effect.all([courseById(id), queued(id)]).pipe(
          Effect.mapError(
            (error) =>
              new CourseError({
                message: `${createdNote(id, name, deviceIds)}, but reading it back failed: ${error.message}`,
              })
          )
        )
        return {
          course_id: id,
          ...summary,
          private: back.rulePK === PRIVATE,
          elevation_source: back.elevationSource ?? null,
          elevations_kept: elevationsKept(payload.geoPoints, back.geoPoints ?? []),
          queued: queuedNow,
        }
      })

      const remove = Effect.fn('GarminCourses.remove')(function* (options: {
        readonly course_id: number
        readonly name: string
        readonly dry_run?: boolean | undefined
      }) {
        const course = yield* courseById(options.course_id)
        if (course.courseName !== options.name) {
          return yield* new CourseError({
            message: `Course ${course.courseId} is "${course.courseName}", not "${options.name}": nothing deleted.`,
          })
        }
        const request: WriteRequest = { method: 'DELETE', path: `${COURSE}/${course.courseId}` }
        const deleted = { course_id: course.courseId, name: course.courseName }
        if (options.dry_run === true) return { dry_run: true, delete: deleted, requests: [request] }
        yield* send(request)
        return {
          deleted,
          still_listed: (yield* list).filter((listed) => listed.course_id === course.courseId),
        }
      })

      return GarminCourses.of({ create, list, remove })
    })
  )
}
