import { symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'

import { dataDir, put, testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, inHours, json, jwt, type FakeRequest } from '../../test/garmin.ts'
import { Garmin } from '../app.ts'
import { MAX_GPX_BYTES } from '../races/race.ts'

import { GarminCourses } from './courses.ts'
import { GarminSession } from './session.ts'

// A fake Garmin Connect in memory: the courses, the devices and their message queue
const courses = new Map<number, Record<string, unknown>>()
const queue: Array<Record<string, unknown>> = []
let devices: Array<Record<string, unknown>> = [
  { deviceId: 3640, productDisplayName: 'Forerunner 965', courseCapable: true },
  { deviceId: 12, productDisplayName: 'Index S2', courseCapable: false },
]
// A device whose messages Garmin refuses, a save it answers without an id, and a course it then
// says it does not know
let refusing: number | null = null
let anonymous = false
let forgetting = false
let nextId = 500

const handle = ({ method, url, body }: FakeRequest): Response => {
  const path = url.pathname
  const course = /^\/course-service\/course\/(\d+)$/u.exec(path)
  if (method === 'GET' && path === '/web-gateway/course/owner/') {
    return json({
      coursesForUser: [...courses.values()].map((saved) => ({
        courseId: saved['courseId'],
        courseName: saved['courseName'],
        activityType: { typeId: 1, typeKey: 'running' },
        privacyRule: { typeId: 2, typeKey: saved['rulePK'] === 2 ? 'private' : 'public' },
        distanceInMeters: saved['distanceMeter'],
        createdDate: saved['createdDate'],
      })),
    })
  }
  if (method === 'GET' && path === '/device-service/deviceregistration/devices') {
    return json(devices)
  }
  if (method === 'POST' && path === '/course-service/course') {
    if (anonymous) return json({})
    nextId += 1
    const saved = {
      ...(JSON.parse(body) as Record<string, unknown>),
      courseId: nextId,
      elevationSource: 3,
      createdDate: 1_790_000_000_000 + nextId,
    }
    courses.set(nextId, saved)
    return json(saved)
  }
  if (course !== null) {
    const saved = courses.get(Number(course[1]))
    if (saved === undefined || forgetting) return json({ message: 'not found' }, { status: 404 })
    if (method === 'GET') return json(saved)
    if (method === 'DELETE') {
      courses.delete(Number(course[1]))
      return new Response(null, { status: 204 })
    }
  }
  if (path === '/device-service/devicemessage/messages') {
    if (method === 'GET') {
      return json({
        messages: queue.map((message, i) => ({
          messageId: i + 1,
          messageType: message['messageType'],
          messageStatus: 'new',
          deviceId: message['deviceId'],
          metaData: { ...message, type: 'deviceMessageMetaData' },
        })),
      })
    }
    const [message] = JSON.parse(body) as Array<Record<string, unknown>>
    if (message === undefined || message['deviceId'] === refusing) {
      return json({ message: 'refused' }, { status: 400 })
    }
    queue.push(message)
    return json([{ ...message, messageId: queue.length }])
  }
  return new Response(`unexpected ${method} ${path}`, { status: 500 })
}

const garmin = fakeGarmin(handle)
const writes = () => garmin.log.filter((request) => request.method !== 'GET')

const TestLayer = testLayer(Garmin, garmin.layer)

const loggedIn = GarminSession.use((session) =>
  session.save(
    {
      di_token: jwt({ exp: inHours(20), client_id: 'client' }),
      di_refresh_token: 'r',
      di_client_id: 'client',
    },
    { display_name: 'runner-1', full_name: 'Test Runner' }
  )
)

// Three points 111 m apart, the middle one without an altitude
const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
<trkpt lat="45.0000000" lon="5.0000000"><ele>200</ele></trkpt>
<trkpt lat="45.0010000" lon="5.0000000"></trkpt>
<trkpt lat="45.0020000" lon="5.0000000"><ele>210.4</ele></trkpt>
</trkseg></trk></gpx>`

const LOOP = { gpx: 'data/gpx/loop.gpx', name: 'Test loop 0.2 km', activity: 'running' } as const

const failure = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => error.message)

layer(TestLayer, { excludeTestServices: true })('GarminCourses', (it) => {
  it.effect('builds the course and its device message in a dry run, sending nothing', () =>
    Effect.gen(function* () {
      yield* loggedIn
      yield* put('gpx/loop.gpx', GPX)
      const dry = (yield* (yield* GarminCourses).create({ ...LOOP, dry_run: true })) as {
        requests: Array<{ method: string; path: string; body: unknown }>
        points: number
        elevations: unknown
        devices: Array<number>
      }
      expect(dry.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
        'POST /course-service/course',
        'POST /device-service/devicemessage/messages',
      ])
      expect(dry.requests[0]?.body).toMatchObject({
        courseName: LOOP.name,
        rulePK: 2,
        activityTypePk: 1,
        startPoint: { latitude: 45, longitude: 5, elevation: 200 },
      })
      expect(dry.requests[1]?.body).toMatchObject([
        { deviceId: 3640, messageUrl: 'course-service/course/fit/<courseId>/3640?elevation=true' },
      ])
      // The scale takes no course
      expect(dry.devices).toEqual([3640])
      expect(dry.points).toBe(3)
      expect(dry.elevations).toEqual({ from_gpx: 2, filled: 1 })
      expect(writes()).toEqual([])
    })
  )

  it.effect('refuses a GPX out of data/, missing or broken, sending nothing', () =>
    Effect.gen(function* () {
      const created = yield* GarminCourses
      const root = yield* dataDir
      // A file outside data/ (beside it, in the test's directory), reached through a symlink inside it
      const outside = join(dirname(root), 'secret.gpx')
      writeFileSync(outside, GPX)
      symlinkSync(outside, join(root, 'gpx', 'link.gpx'))
      yield* put(
        'gpx/broken.gpx',
        '<gpx><trk><trkseg><trkpt lat="91" lon="0"/></trkseg></trk></gpx>'
      )
      const refused = (gpx: string) => failure(created.create({ ...LOOP, gpx, dry_run: true }))
      expect(yield* refused('../garmin.db.gpx')).toBe('../garmin.db.gpx: not a path inside data/.')
      expect(yield* refused('gpx/link.gpx')).toBe('data/gpx/link.gpx is outside data/.')
      expect(yield* refused('gpx/missing.gpx')).toBe('No file data/gpx/missing.gpx.')
      expect(yield* refused('gpx/broken.gpx')).toBe('data/gpx/broken.gpx: un point hors du globe')
      expect(yield* refused('no-such-race-2030')).toBe('No file data/races/no-such-race-2030.gpx.')
      // A sparse file one byte over the limit: refused before it is read
      yield* put('gpx/huge.gpx', '')
      truncateSync(join(root, 'gpx', 'huge.gpx'), MAX_GPX_BYTES + 1)
      expect(yield* refused('gpx/huge.gpx')).toBe('data/gpx/huge.gpx: over 20 MB, not a course.')
      expect(writes()).toEqual([])
    })
  )

  it.effect('creates it private, sends it to the watch, and reads it back', () =>
    Effect.gen(function* () {
      const created = yield* GarminCourses
      const done = (yield* created.create(LOOP)) as Record<string, unknown> & { course_id: number }
      const id = done.course_id
      expect(writes().map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
        'POST /course-service/course',
        'POST /device-service/devicemessage/messages',
      ])
      expect(JSON.parse(writes()[1]?.body ?? '')).toEqual([
        {
          deviceId: 3640,
          messageUrl: `course-service/course/fit/${id}/3640?elevation=true`,
          messageType: 'courses',
          messageName: LOOP.name,
          groupName: null,
          priority: 0,
          fileType: 'FIT',
          metaDataId: id,
        },
      ])
      expect(done).toMatchObject({
        name: LOOP.name,
        gpx: 'data/gpx/loop.gpx',
        distance_m: 222,
        private: true,
        elevation_source: 3,
        elevations_kept: true,
        devices: [3640],
        queued: [{ device_id: 3640, status: 'new' }],
      })
      expect(yield* created.list).toMatchObject([{ course_id: id, name: LOOP.name, private: true }])
      // The same name again: refused, nothing sent
      const before = writes().length
      expect(yield* failure(created.create(LOOP))).toBe(
        `A course named "${LOOP.name}" is already on Garmin Connect (${id}): delete it first, or pick another name.`
      )
      expect(writes()).toHaveLength(before)
    })
  )

  it.effect('says what was done when a step after the save fails', () =>
    Effect.gen(function* () {
      const created = yield* GarminCourses
      // Garmin saves it but answers without its id
      anonymous = true
      expect(yield* failure(created.create({ ...LOOP, name: 'Anonymous' }))).toBe(
        'Garmin answered the save without a courseId.'
      )
      anonymous = false
      // A second watch refuses the message: the first one has the course
      devices = [...devices, { deviceId: 4000, courseCapable: true }]
      refusing = 4000
      expect(yield* failure(created.create({ ...LOOP, name: 'Two watches' }))).toMatch(
        /^Course \d+ "Two watches" was created and sent to 3640, but sending it to 4000 failed: /u
      )
      // No watch, and Garmin no longer finds the course on reading it back
      devices = []
      forgetting = true
      expect(yield* failure(created.create({ ...LOOP, name: 'No watch' }))).toMatch(
        /^Course (\d+) "No watch" was created, but reading it back failed: No course \1\.$/u
      )
      forgetting = false
    })
  )

  it.effect('deletes one course, named exactly', () =>
    Effect.gen(function* () {
      const created = yield* GarminCourses
      const [course] = (yield* created.list).filter((listed) => listed.name === LOOP.name)
      const id = course?.course_id ?? 0
      const before = writes().length
      expect(yield* failure(created.remove({ course_id: id, name: 'Test' }))).toBe(
        `Course ${id} is "${LOOP.name}", not "Test": nothing deleted.`
      )
      expect(yield* failure(created.remove({ course_id: 1, name: LOOP.name }))).toBe('No course 1.')
      const dry = yield* created.remove({ course_id: id, name: LOOP.name, dry_run: true })
      expect(dry).toEqual({
        dry_run: true,
        delete: { course_id: id, name: LOOP.name },
        requests: [{ method: 'DELETE', path: `/course-service/course/${id}` }],
      })
      expect(writes()).toHaveLength(before)

      expect(yield* created.remove({ course_id: id, name: LOOP.name })).toEqual({
        deleted: { course_id: id, name: LOOP.name },
        still_listed: [],
      })
      expect(writes().at(-1)).toMatchObject({ method: 'DELETE' })
      expect(writes().at(-1)?.url.pathname).toBe(`/course-service/course/${id}`)
    })
  )
})
