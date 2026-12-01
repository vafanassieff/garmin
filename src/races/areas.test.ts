import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, layer } from '@effect/vitest'
import { ConfigProvider, Effect, Layer, Option } from 'effect'

import { dataDir, put, testLayer } from '../../test/fixtures.ts'
import { fakeGarmin } from '../../test/garmin.ts'
import { terrariumPng } from '../../test/races.ts'
import { Storage } from '../ingest.ts'

import { areaBox, BIL_BYTES, planFor, tilesOf } from './area.ts'
import { type AreaOptions, Areas, building, makeAreas } from './areas.ts'
import { Terrain } from './terrain.ts'
import type { Bounds } from './terrarium.ts'

// A made-up IGN and AWS: RGE ALTI at 1 234.5 m east of a border (lon 2.965), none west of it; a
// photo for each even column, 404 for the odd ones; AWS at 600 m. The first relief asked answers
// 503 once (asked again); `failing` makes IGN refuse every relief.
const BORDER_X = (2.965 * 20_037_508.342789244) / 180
let failing = false
let unavailable = 1
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('a photo')])
const ign = fakeGarmin(({ url }) => {
  if (url.hostname === 's3.amazonaws.com') return new Response(terrariumPng(() => 600))
  if (url.pathname === '/wms-r') {
    if (failing) return new Response('<ServiceException/>', { status: 400 })
    if (unavailable > 0) {
      unavailable -= 1
      return new Response('busy', { status: 503 })
    }
    const [minx = 0, , maxx = 0] = (url.searchParams.get('BBOX') ?? '').split(',').map(Number)
    const bytes = new Uint8Array(BIL_BYTES)
    const view = new DataView(bytes.buffer)
    for (let p = 0; p < 256 * 256; p += 1) {
      const x = minx + (((p % 256) + 0.5) * (maxx - minx)) / 256
      view.setFloat32(p * 4, x < BORDER_X ? -99_999 : 1234.5, true)
    }
    return new Response(bytes, { headers: { 'content-type': 'image/x-bil;bits=32' } })
  }
  if (url.pathname === '/wmts') {
    return Number(url.searchParams.get('TILECOL')) % 2 === 0
      ? new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
      : new Response('<ExceptionReport>No data found</ExceptionReport>', { status: 404 })
  }
  return new Response('?', { status: 500 })
})

// Small budgets: tens of tiles, no pause between requests
const OPTIONS: AreaOptions = {
  dem: { minzoom: 8, maxzoom: 15, tiles: 30 },
  photos: { minzoom: 8, maxzoom: 16, tiles: 60 },
  gap: 0,
}
const TestLayer = testLayer(
  Layer.effect(Areas, makeAreas(OPTIONS)).pipe(
    Layer.provideMerge(Terrain.layer),
    Layer.provideMerge(Storage)
  ),
  ign.layer
)

// The area's build, waited for
const settled = (area: string) =>
  Effect.gen(function* () {
    const areas = yield* Areas
    for (let i = 0; i < 400; i += 1) {
      const progress = yield* areas.progress(area)
      if (progress !== null && !building(progress.phase)) return progress
      yield* Effect.sleep('25 millis')
    }
    throw new Error(`${area} still building`)
  })

const folders = (folder: string) =>
  Effect.map(dataDir, (dir) => {
    try {
      return readdirSync(join(dir, folder)).toSorted()
    } catch {
      return []
    }
  })

// A 3 km run on the Puy de Dôme, across the border
const RUN: Bounds = [2.95, 45.76, 2.98, 45.78]

layer(TestLayer, { excludeTestServices: true })('Areas', (it) => {
  it.effect('downloads the relief and the photos around a run, then serves them', () =>
    Effect.gen(function* () {
      const areas = yield* Areas
      const terrain = yield* Terrain
      expect(yield* areas.progress('run-1')).toBeNull()
      const started = yield* areas.build('run-1', RUN)
      expect(started).toMatchObject({ area: 'run-1', phase: 'queued' })
      // Asked again while it runs: the same build, not a second
      expect(building((yield* areas.build('run-1', RUN)).phase)).toBe(true)
      const done = yield* settled('run-1')
      expect(done).toMatchObject({ phase: 'done', error: null })
      expect(done.done).toBe(done.total)

      const box = areaBox(RUN)
      const demPlan = planFor(box, OPTIONS.dem)
      const photoPlan = planFor(box, OPTIONS.photos)
      if (demPlan === null || photoPlan === null) throw new Error('no plan')
      expect(done.total).toBe(demPlan.count + photoPlan.count)
      const dem = (yield* terrain.areas).find((area) => area.area === 'run-1')
      expect(dem).toMatchObject({
        tiles: '/terrain/run-1/{z}/{x}/{y}.png',
        minzoom: 8,
        maxzoom: demPlan.maxzoom,
        bounds: box,
        attribution: expect.stringMatching(/RGE ALTI.*AWS/u),
      })
      const photos = (yield* terrain.photos).find((area) => area.area === 'run-1')
      expect(photos).toMatchObject({
        tiles: '/ortho/run-1/{z}/{x}/{y}.jpg',
        maxzoom: photoPlan.maxzoom,
        bounds: box,
      })
      // Each tile asked once (and the 503 once more): the relief's, AWS's where IGN had none, the
      // photos'
      const asked = (path: string) => ign.log.filter((request) => request.url.pathname === path)
      expect(asked('/wms-r')).toHaveLength(1 + done.total - asked('/wmts').length)
      expect(ign.log.some((request) => request.url.hostname === 's3.amazonaws.com')).toBe(true)
      // A photo IGN has is served as it came, one it has not is absent
      const tiles = tilesOf(photoPlan.ranges)
      expect(tiles.some(({ x }) => x % 2 === 1)).toBe(true)
      for (const { z, x, y } of tiles) {
        const served = yield* terrain.photo(`run-1/${z}/${x}/${y}.jpg`)
        expect(Option.map(served, ({ bytes }) => bytes.length)).toEqual(
          x % 2 === 0 ? Option.some(jpeg.length) : Option.none()
        )
      }

      // The altitudes now read from it: IGN's east of the border, AWS's west of it
      const east = yield* terrain.elevations([{ lat: 45.77, lon: 2.975 }])
      expect(east.dem.area).toBe('run-1')
      expect(east.metres[0]).toBeCloseTo(1234.5, 1)
      const west = yield* terrain.elevations([{ lat: 45.77, lon: 2.94 }])
      expect(west.metres[0]).toBeCloseTo(600, 1)
      // Nothing left beside the areas
      expect(yield* folders('terrain')).toEqual(['run-1'])
      expect(yield* folders('ortho')).toEqual(['run-1'])

      // Held already: done at once, nothing asked
      const before = ign.log.length
      expect(yield* areas.build('run-1', [2.955, 45.765, 2.975, 45.775])).toMatchObject({
        phase: 'done',
      })
      expect(ign.log.length).toBe(before)

      // A wider course under the same name: rebuilt over the last one
      const wider: Bounds = [2.9, 45.74, 3, 45.8]
      yield* areas.build('run-1', wider)
      expect(yield* settled('run-1')).toMatchObject({ phase: 'done' })
      const rebuilt = (yield* terrain.areas).find((area) => area.area === 'run-1')
      expect(rebuilt?.bounds).toEqual(areaBox(wider))
      expect(yield* folders('terrain')).toEqual(['run-1'])
    })
  )

  it.effect('leaves nothing behind when IGN refuses', () =>
    Effect.gen(function* () {
      const areas = yield* Areas
      const terrain = yield* Terrain
      failing = true
      yield* areas.build('run-2', [6.86, 45.91, 6.88, 45.93])
      const failed = yield* settled('run-2')
      failing = false
      expect(failed).toMatchObject({ phase: 'failed', error: expect.stringMatching(/HTTP 400/u) })
      expect((yield* terrain.areas).map((area) => area.area)).not.toContain('run-2')
      expect(yield* folders('terrain')).not.toContain('run-2.part')
      expect(yield* folders('ortho')).not.toContain('run-2.part')
      // Asked again: built this time
      yield* areas.build('run-2', [6.86, 45.91, 6.88, 45.93])
      expect(yield* settled('run-2')).toMatchObject({ phase: 'done' })
    })
  )

  it.effect('removes at start what a build cut short left behind, nothing else', () =>
    Effect.gen(function* () {
      yield* put('terrain/run-3.part/8/130/91.png', 'half a tile')
      yield* put('ortho/run-3.old/tiles.json', '{}')
      yield* put('terrain/work/notes.part', 'not an area')
      const dir = yield* dataDir
      // The server starting again over that data/
      yield* makeAreas(OPTIONS).pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DATA_DIR: dir }))),
        Effect.scoped
      )
      expect(yield* folders('terrain')).not.toContain('run-3.part')
      expect(yield* folders('ortho')).not.toContain('run-3.old')
      expect(yield* folders('terrain')).toContain('work')
      expect(yield* folders('terrain')).toContain('run-1')
    })
  )
})
