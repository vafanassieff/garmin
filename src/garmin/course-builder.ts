import { posix } from 'node:path'

import { Option, Result, Schema } from 'effect'

import { cumulative, fillGaps } from '../races/course.ts'
import type { Fix } from '../races/gpx.ts'
import { racePaths, SlugSchema } from '../races/race.ts'

import type { WriteRequest } from './workouts.ts'

// A Garmin Connect course (a route the watch guides along) from a GPX, without I/O: the body
// Connect's web client saves, built from the GPX's own points and altitudes (Garmin's GPX import
// drops the <ele> and resamples the track), the device message of its "send to device", and
// Garmin's answers read back.

export const COURSE_ACTIVITIES = ['running', 'trail_running'] as const
export type CourseActivity = (typeof COURSE_ACTIVITIES)[number]

// Garmin's activity type ids (running 1, recorded; trail_running 6, in three clients)
const ACTIVITY_TYPE_PK: Record<CourseActivity, number> = { running: 1, trail_running: 6 }

// Garmin's privacy rules: 1 public, 2 private, 4 group
export const PRIVATE = 2

export const DEVICE_MESSAGES = '/device-service/devicemessage/messages'

// A GPX's points (parseGpx's: two at least), as a type
export type Track = readonly [Fix, Fix, ...ReadonlyArray<Fix>]

export const trackOf = (fixes: ReadonlyArray<Fix>): Track | undefined => {
  const [first, second, ...rest] = fixes
  return first === undefined || second === undefined ? undefined : [first, second, ...rest]
}

const isSlug = Schema.is(SlugSchema)

// Where create_course's `gpx` points under data/ (relative to it), or why not: a race's slug
// (races/<slug>.gpx), or a .gpx path, "data/" optional, that stays inside data/
export const gpxPathOf = (source: string): Result.Result<string, string> => {
  const trimmed = source.trim()
  if (isSlug(trimmed)) return Result.succeed(racePaths(trimmed).gpx)
  const relative = posix.normalize(trimmed.replace(/^(?:\.\/)?data\//u, ''))
  if (posix.isAbsolute(relative) || relative.split('/').includes('..')) {
    return Result.fail(`${source}: not a path inside data/.`)
  }
  return /\.gpx$/iu.test(relative)
    ? Result.succeed(relative)
    : Result.fail(`${source}: neither a race's slug nor a .gpx file of data/.`)
}

export interface GeoPoint {
  readonly latitude: number
  readonly longitude: number
  readonly elevation: number | null
  readonly distance: number
  readonly timestamp: null
}

// Garmin's course of these points: private, the distance along them, the GPX's own altitudes (a
// missing one interpolated from its neighbours along the way; none in the file: null, Garmin's)
export const coursePayload = (
  fixes: Track,
  course: { readonly name: string; readonly activity: CourseActivity }
) => {
  const along = cumulative(fixes)
  const altitudes = fillGaps(
    along,
    fixes.map((fix) => fix.ele)
  )
  const point = (fix: Fix, i: number): GeoPoint => ({
    latitude: fix.lat,
    longitude: fix.lon,
    elevation: altitudes?.[i] ?? null,
    distance: along[i] ?? 0,
    timestamp: null,
  })
  return {
    courseName: course.name,
    activityTypePk: ACTIVITY_TYPE_PK[course.activity],
    rulePK: PRIVATE,
    // The source the courses made on Connect carry (the account's own; Connect's web template)
    sourceTypeId: 3,
    coordinateSystem: 'WGS84',
    geoPoints: fixes.map((fix, i) => point(fix, i)),
    startPoint: point(fixes[0], 0),
    distanceMeter: along.at(-1) ?? 0,
    courseLines: [],
    coursePoints: [],
    elapsedSeconds: null,
    speedMeterPerSecond: null,
    openStreetMap: false,
    matchedToSegments: false,
    includeLaps: false,
    hasPaceBand: false,
    hasPowerGuide: false,
    hasTurnDetectionDisabled: false,
    favorite: false,
  } as const
}

// Connect's "send to device": the message that queues the course's FIT for one device (the dry run
// shows it before Garmin gave the course its id)
export const messageRequest = (
  course: { readonly courseId: number | '<courseId>'; readonly courseName: string },
  deviceId: number
): WriteRequest => ({
  method: 'POST',
  path: DEVICE_MESSAGES,
  body: [
    {
      deviceId,
      messageUrl: `course-service/course/fit/${course.courseId}/${deviceId}?elevation=true`,
      messageType: 'courses',
      messageName: course.courseName,
      groupName: null,
      priority: 0,
      fileType: 'FIT',
      metaDataId: course.courseId,
    },
  ],
})

// Whether Garmin kept the altitudes it was sent (the same points, each within 5 cm); null when
// none was sent
export const elevationsKept = (
  sent: ReadonlyArray<GeoPoint>,
  got: ReadonlyArray<{ readonly elevation?: number | null | undefined }>
): boolean | null =>
  sent.every((point) => point.elevation === null)
    ? null
    : sent.length === got.length &&
      sent.every((point, i) => {
        const back = got[i]?.elevation
        return (
          point.elevation === null ||
          (typeof back === 'number' && Math.abs(back - point.elevation) <= 0.05)
        )
      })

const decode =
  <S extends Schema.Decoder<unknown>>(schema: S) =>
  (value: unknown) =>
    Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value))

const Id = Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))
const Key = Schema.optional(Schema.NullOr(Schema.Struct({ typeKey: Schema.String })))
const Metres = Schema.optional(Schema.NullOr(Schema.Number))
const Listed = Schema.Struct({
  courseId: Id,
  courseName: Schema.String,
  activityType: Key,
  privacyRule: Key,
  distanceInMeters: Metres,
  elevationGainInMeters: Metres,
  // Epoch milliseconds
  createdDate: Schema.optional(Schema.NullOr(Schema.Number)),
})
const Owned = Schema.Struct({ coursesForUser: Schema.Array(Schema.Unknown) })
const Device = Schema.Struct({ deviceId: Id, courseCapable: Schema.optional(Schema.Boolean) })
const Queue = Schema.Struct({ messages: Schema.Array(Schema.Unknown) })
const Message = Schema.Struct({
  deviceId: Schema.Number,
  messageType: Schema.String,
  messageStatus: Schema.optional(Schema.NullOr(Schema.String)),
  metaData: Schema.Struct({ metaDataId: Schema.Number }),
})

export interface ListedCourse {
  readonly course_id: number
  readonly name: string
  readonly activity: string | null
  readonly private: boolean
  readonly distance_m: number | null
  readonly elevation_gain_m: number | null
  readonly created: string | null
}

// The account's courses (/web-gateway/course/owner/'s answer), newest first
export const listedCourses = (answer: unknown): ReadonlyArray<ListedCourse> =>
  (decode(Owned)(answer)?.coursesForUser ?? [])
    .flatMap((raw) => {
      const course = decode(Listed)(raw)
      return course === undefined ? [] : [course]
    })
    .toSorted((a, b) => (b.createdDate ?? 0) - (a.createdDate ?? 0))
    .map((course) => ({
      course_id: course.courseId,
      name: course.courseName,
      activity: course.activityType?.typeKey ?? null,
      private: course.privacyRule?.typeKey === 'private',
      distance_m: course.distanceInMeters ?? null,
      elevation_gain_m: course.elevationGainInMeters ?? null,
      created:
        typeof course.createdDate === 'number' ? new Date(course.createdDate).toISOString() : null,
    }))

// The devices that take courses (/device-service/deviceregistration/devices' answer): not a scale
export const courseCapableIds = (answer: unknown): ReadonlyArray<number> =>
  (Array.isArray(answer) ? answer : []).flatMap((raw) => {
    const device = decode(Device)(raw)
    return device?.courseCapable === true ? [device.deviceId] : []
  })

// The course's messages queued for the devices (GET /device-service/devicemessage/messages' answer)
export const queuedFor = (
  answer: unknown,
  courseId: number
): ReadonlyArray<{ readonly device_id: number; readonly status: string | null }> =>
  (decode(Queue)(answer)?.messages ?? []).flatMap((raw) => {
    const message = decode(Message)(raw)
    return message?.messageType === 'courses' && message.metaData.metaDataId === courseId
      ? [{ device_id: message.deviceId, status: message.messageStatus ?? null }]
      : []
  })
