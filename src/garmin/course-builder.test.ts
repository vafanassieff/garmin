import { Result } from 'effect'
import { describe, expect, it } from 'vitest'

import type { Fix } from '../races/gpx.ts'

import {
  courseCapableIds,
  coursePayload,
  elevationsKept,
  gpxPathOf,
  listedCourses,
  messageRequest,
  queuedFor,
  trackOf,
  type Track,
} from './course-builder.ts'

// Three points along a meridian, 0.001° (111.2 m) apart, the middle one without an altitude
const TRACK: Track = [
  { lat: 45, lon: 5, ele: 200 },
  { lat: 45.001, lon: 5, ele: null },
  { lat: 45.002, lon: 5, ele: 210.4 },
]
const FLAT: Track = [
  { lat: 45, lon: 5, ele: null },
  { lat: 45.001, lon: 5, ele: null },
]

describe('gpxPathOf', () => {
  it("takes a race's slug or a .gpx file inside data/", () => {
    expect(gpxPathOf('marathon-de-paris-2027')).toEqual(
      Result.succeed('races/marathon-de-paris-2027.gpx')
    )
    expect(gpxPathOf('data/gpx/2026-08-04-boucle.gpx')).toEqual(
      Result.succeed('gpx/2026-08-04-boucle.gpx')
    )
    expect(gpxPathOf(' gpx/a.GPX ')).toEqual(Result.succeed('gpx/a.GPX'))
    expect(gpxPathOf('./data/races/x.gpx')).toEqual(Result.succeed('races/x.gpx'))
    // Back inside data/ once normalized
    expect(gpxPathOf('gpx/../races/x.gpx')).toEqual(Result.succeed('races/x.gpx'))
  })

  it('refuses a path out of data/ or a file that is not a GPX', () => {
    for (const outside of ['../x.gpx', '/etc/x.gpx', 'data/../x.gpx', 'gpx/../../x.gpx']) {
      expect(gpxPathOf(outside)).toEqual(Result.fail(`${outside}: not a path inside data/.`))
    }
    expect(gpxPathOf('garmin.db')).toEqual(
      Result.fail("garmin.db: neither a race's slug nor a .gpx file of data/.")
    )
    expect(Result.isFailure(gpxPathOf(''))).toBe(true)
  })
})

describe('coursePayload', () => {
  it("builds a private course of the GPX's points and altitudes", () => {
    const payload = coursePayload(TRACK, { name: 'Boucle', activity: 'running' })
    expect(payload).toMatchObject({
      courseName: 'Boucle',
      activityTypePk: 1,
      rulePK: 2,
      sourceTypeId: 3,
      coordinateSystem: 'WGS84',
      courseLines: [],
      coursePoints: [],
    })
    // The GPX's altitudes as they are, the missing one halfway along
    const [first, middle, last] = payload.geoPoints.map((point) => point.elevation)
    expect([first, last]).toEqual([200, 210.4])
    expect(middle).toBeCloseTo(205.2, 6)
    expect(payload.geoPoints.map((point) => Math.round(point.distance * 10) / 10)).toEqual([
      0, 111.2, 222.4,
    ])
    expect(payload.distanceMeter).toBe(payload.geoPoints[2]?.distance)
    expect(payload.startPoint).toEqual(payload.geoPoints[0])
    expect(payload.startPoint).toEqual({
      latitude: 45,
      longitude: 5,
      elevation: 200,
      distance: 0,
      timestamp: null,
    })
    expect(coursePayload(TRACK, { name: 'Trail', activity: 'trail_running' }).activityTypePk).toBe(
      6
    )
  })

  it('leaves the altitudes to Garmin when the GPX has none', () => {
    const payload = coursePayload(FLAT, { name: 'x', activity: 'running' })
    expect(payload.geoPoints.map((point) => point.elevation)).toEqual([null, null])
  })
})

it('narrows two points or more to a track', () => {
  const one: ReadonlyArray<Fix> = [{ lat: 1, lon: 2, ele: null }]
  expect(trackOf(one)).toBeUndefined()
  expect(trackOf(TRACK)).toEqual(TRACK)
})

it('queues the course for a device as Connect does, its id to come in a dry run', () => {
  expect(messageRequest({ courseId: 77, courseName: 'Boucle' }, 3640)).toEqual({
    method: 'POST',
    path: '/device-service/devicemessage/messages',
    body: [
      {
        deviceId: 3640,
        messageUrl: 'course-service/course/fit/77/3640?elevation=true',
        messageType: 'courses',
        messageName: 'Boucle',
        groupName: null,
        priority: 0,
        fileType: 'FIT',
        metaDataId: 77,
      },
    ],
  })
  expect(messageRequest({ courseId: '<courseId>', courseName: 'B' }, 1).body).toMatchObject([
    { messageUrl: 'course-service/course/fit/<courseId>/1?elevation=true' },
  ])
})

it('tells whether Garmin kept the altitudes it was sent', () => {
  const sent = coursePayload(TRACK, { name: 'x', activity: 'running' }).geoPoints
  expect(
    elevationsKept(sent, [{ elevation: 200 }, { elevation: 205.22 }, { elevation: 210.4 }])
  ).toBe(true)
  // Replaced by Garmin's, or resampled into other points
  expect(elevationsKept(sent, [{ elevation: 200 }, { elevation: 207 }, { elevation: 210.4 }])).toBe(
    false
  )
  expect(elevationsKept(sent, [{ elevation: 200 }, { elevation: 210.4 }])).toBe(false)
  expect(elevationsKept(sent, [{ elevation: 200 }, {}, { elevation: null }])).toBe(false)
  // None sent: nothing to keep
  const none = coursePayload(FLAT, { name: 'x', activity: 'running' }).geoPoints
  expect(elevationsKept(none, [{ elevation: 3 }, { elevation: 4 }])).toBeNull()
})

// Garmin's answers, in the shapes read from the account (made-up values)
it("reads the account's courses, newest first", () => {
  const course = (courseId: number, createdDate: number) => ({
    courseId,
    courseName: `C${courseId}`,
    activityType: { typeId: 1, typeKey: 'running' },
    privacyRule: { typeId: 2, typeKey: 'private' },
    distanceInMeters: 10793.78,
    elevationGainInMeters: 41.4,
    createdDate,
  })
  expect(
    listedCourses({
      coursesForUser: [
        course(1, 1_788_678_934_000),
        { courseName: 'no id' },
        { ...course(2, 1_790_000_000_000), privacyRule: { typeKey: 'public' }, activityType: null },
      ],
    })
  ).toEqual([
    {
      course_id: 2,
      name: 'C2',
      activity: null,
      private: false,
      distance_m: 10793.78,
      elevation_gain_m: 41.4,
      created: '2026-09-21T14:13:20.000Z',
    },
    {
      course_id: 1,
      name: 'C1',
      activity: 'running',
      private: true,
      distance_m: 10793.78,
      elevation_gain_m: 41.4,
      created: '2026-09-06T07:15:34.000Z',
    },
  ])
  expect(listedCourses(null)).toEqual([])
})

it('sends to the devices that take courses, and finds their queued messages', () => {
  expect(
    courseCapableIds([
      { deviceId: 3640, productDisplayName: 'Forerunner 965', courseCapable: true },
      { deviceId: 12, productDisplayName: 'Index S2', courseCapable: false },
      { deviceId: 13 },
    ])
  ).toEqual([3640])
  expect(courseCapableIds({ devices: [] })).toEqual([])
  const message = (messageType: string, metaDataId: number) => ({
    messageId: 1,
    messageType,
    messageStatus: 'new',
    deviceId: 3640,
    metaData: { messageUrl: '…', metaDataId },
  })
  expect(
    queuedFor(
      { messages: [message('courses', 77), message('workouts', 77), message('courses', 78)] },
      77
    )
  ).toEqual([{ device_id: 3640, status: 'new' }])
})
