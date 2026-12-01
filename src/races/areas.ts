import { join } from 'node:path'

import {
  Cause,
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  FiberMap,
  FileSystem,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
  Semaphore,
} from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { body } from '../http-body.ts'

import {
  areaBox,
  areaJson,
  awsUrl,
  type Budget,
  bilMetres,
  DEM_ATTRIBUTION,
  DEM_BUDGET,
  gapsIn,
  ignElevationUrl,
  ignPhotoUrl,
  isJpeg,
  PHOTO_ATTRIBUTION,
  PHOTO_BUDGET,
  type Plan,
  planFor,
  type Tile,
  terrariumOf,
  tilesOf,
} from './area.ts'
import { Terrain } from './terrain.ts'
import { AWS, type Bounds, decodePng, demFor, encodePng, orthoFor } from './terrarium.ts'

// The map areas the server downloads itself: around a race's course or a past run's track, IGN's
// relief (RGE ALTI, terrarium PNGs in data/terrain/<area>) and aerial photos (BD ORTHO, JPEGs in
// data/ortho/<area>), which terrain.ts then serves as any area. One build at a time, in the
// background; its progress kept in memory. An area is written beside its folder (<area>.part,
// never served: terrarium.ts's guard has no dot) with its tiles.json last, then renamed into place:
// a half-built area is never seen, and a failed one is removed.

export class AreaError extends Schema.TaggedError<AreaError>()('AreaError', {
  message: Schema.String,
  // Worth asking again: a timeout, a 429, a 5xx, the network
  retryable: Schema.Boolean,
}) {}

export type AreaPhase = 'queued' | 'relief' | 'photos' | 'done' | 'failed'

export interface AreaProgress {
  readonly area: string
  readonly phase: AreaPhase
  // Tiles fetched, of the relief's and the photos' together
  readonly done: number
  readonly total: number
  readonly error: string | null
}

export const building = (phase: AreaPhase) =>
  phase === 'queued' || phase === 'relief' || phase === 'photos'

export interface AreaOptions {
  readonly dem: Budget
  readonly photos: Budget
  // Between two requests' starts, at least: IGN's WMS allows 40 a second from one address
  readonly gap: Duration.Input
}

const DEFAULTS: AreaOptions = { dem: DEM_BUDGET, photos: PHOTO_BUDGET, gap: '50 millis' }

// Requests in flight at once, and each one's deadline (a z8 relief takes 0.3 s, a photo 0.1 s)
const CONCURRENCY = 6
const TIMEOUT = '30 seconds'
// A BIL is 256 KB exactly, a photo 15–40 KB, an AWS tile under 200 KB
const BIL_CAP = 300 * 1024
const PHOTO_CAP = 1024 * 1024
const AWS_CAP = 2 * 1024 * 1024
// A transient failure is asked again 3 times, 1 s, 2 s then 4 s later
const RETRY = Schedule.exponential('1 second')
// An area being written, or the last one being replaced
const LEFTOVER = /^[a-z0-9-]{1,32}\.(?:part|old)$/u

export const makeAreas = (options: AreaOptions) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const http = yield* HttpClient.HttpClient
    const terrain = yield* Terrain
    const dataDir = yield* Config.String('DATA_DIR')
    const progress = yield* Ref.make(new Map<string, AreaProgress>())
    const jobs = yield* FiberMap.make<string>()
    const one = yield* Semaphore.make(1)
    // When the next request may start (ms)
    const next = yield* Ref.make(0)
    const gap = Duration.toMillis(options.gap)
    const remove = (path: string) => fs.remove(path, { recursive: true, force: true })

    // What a build cut short left behind (the server stopped mid-way): removed, as none runs yet.
    // Only the server builds areas (the single writer, see deploy/README.md).
    yield* Effect.forEach(['terrain', 'ortho'], (folder) =>
      fs.readDirectory(join(dataDir, folder)).pipe(
        Effect.flatMap((names) =>
          Effect.forEach(
            names.filter((name) => LEFTOVER.test(name)),
            (name) => remove(join(dataDir, folder, name))
          )
        ),
        Effect.ignore
      )
    )

    const set = (area: string, update: Omit<AreaProgress, 'area'>) =>
      Ref.update(progress, (all) => new Map(all).set(area, { area, ...update }))
    const advance = (area: string) =>
      Ref.update(progress, (all) => {
        const current = all.get(area)
        return current === undefined
          ? all
          : new Map(all).set(area, { ...current, done: current.done + 1 })
      })

    // Our turn to send a request, `gap` after the last one's start
    const pace = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const wait = yield* Ref.modify(next, (at) => {
        const start = Math.max(now, at)
        return [start - now, start + gap] as const
      })
      if (wait > 0) yield* Effect.sleep(Duration.millis(wait))
    })

    // A GET's status and body (capped), asked again on a transient failure
    const get = (what: string, url: string, cap: number) =>
      Effect.gen(function* () {
        yield* pace
        const response = yield* http.execute(HttpClientRequest.get(url))
        const bytes = yield* body(what, response, cap)
        const { status } = response
        if (status === 429 || status >= 500) {
          return yield* new AreaError({ message: `${what}: HTTP ${status}`, retryable: true })
        }
        return { status, bytes }
      }).pipe(
        Effect.timeoutOrElse({
          duration: TIMEOUT,
          orElse: () =>
            Effect.fail(new AreaError({ message: `${what}: no answer in 30 s`, retryable: true })),
        }),
        Effect.mapError((error) =>
          error._tag === 'AreaError'
            ? error
            : new AreaError({ message: `${what}: ${error.message}`, retryable: true })
        ),
        Effect.retry({ while: (error) => error.retryable, times: 3, schedule: RETRY })
      )

    const refused = (message: string) => new AreaError({ message, retryable: false })

    const write = (dir: string, { z, x, y }: Tile, extension: string, bytes: Uint8Array) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(join(dir, String(z), String(x)), { recursive: true })
        yield* fs.writeFile(join(dir, String(z), String(x), `${y}.${extension}`), bytes)
      })

    // A relief tile: IGN's altitudes, AWS's where IGN has none; whether AWS filled any
    const reliefTile = (dir: string, tile: Tile) =>
      Effect.gen(function* () {
        const at = `${tile.z}/${tile.x}/${tile.y}`
        const ign = yield* get(`IGN relief ${at}`, ignElevationUrl(tile), BIL_CAP)
        if (ign.status !== 200) return yield* refused(`IGN relief ${at}: HTTP ${ign.status}`)
        const metres = bilMetres(ign.bytes)
        if (metres === null) return yield* refused(`IGN relief ${at}: not a 256 px BIL`)
        const fallback =
          gapsIn(metres) === 0
            ? null
            : yield* get(`AWS relief ${at}`, awsUrl(tile), AWS_CAP).pipe(
                Effect.flatMap(({ status, bytes }) => {
                  const raster = status === 200 ? decodePng(bytes) : null
                  return raster === null
                    ? Effect.fail(refused(`AWS relief ${at}: HTTP ${status}, not a terrarium PNG`))
                    : Effect.succeed(raster)
                })
              )
        const raster = terrariumOf(metres, fallback)
        if (raster === null) return yield* refused(`relief ${at}: a pixel without altitude`)
        yield* write(dir, tile, 'png', encodePng(raster))
        return fallback !== null
      })

    // A photo tile as IGN serves it; none where IGN has none (404)
    const photoTile = (dir: string, tile: Tile) =>
      Effect.gen(function* () {
        const at = `${tile.z}/${tile.x}/${tile.y}`
        const { status, bytes } = yield* get(`IGN photo ${at}`, ignPhotoUrl(tile), PHOTO_CAP)
        if (status === 404) return false
        if (status !== 200 || !isJpeg(bytes)) {
          return yield* refused(`IGN photo ${at}: HTTP ${status}, not a JPEG`)
        }
        yield* write(dir, tile, 'jpg', bytes)
        return true
      })

    // One part of an area, into <folder>/<area>.part: its tiles, then its tiles.json; false when
    // not a tile came (IGN has no photo of the box), and then no folder
    const part = <E>(
      folder: 'terrain' | 'ortho',
      area: string,
      box: Bounds,
      plan: Plan,
      fetch: (dir: string, tile: Tile) => Effect.Effect<boolean, E>
    ) =>
      Effect.gen(function* () {
        const dir = join(dataDir, folder, `${area}.part`)
        yield* remove(dir)
        yield* fs.makeDirectory(dir, { recursive: true })
        const flags = yield* Effect.forEach(
          tilesOf(plan.ranges),
          (tile) => Effect.tap(fetch(dir, tile), () => advance(area)),
          { concurrency: CONCURRENCY }
        )
        if (folder === 'ortho' && !flags.includes(true)) {
          yield* remove(dir)
          return false
        }
        const attribution =
          folder === 'ortho'
            ? PHOTO_ATTRIBUTION
            : flags.includes(true)
              ? `${DEM_ATTRIBUTION} · ${AWS.attribution}`
              : DEM_ATTRIBUTION
        const json = areaJson(folder, area, plan, box, attribution)
        yield* fs.writeFileString(join(dir, 'tiles.json'), `${JSON.stringify(json, null, 2)}\n`)
        return true
      })

    // A part built, renamed into place over the area's last one
    const publish = (folder: 'terrain' | 'ortho', area: string) =>
      Effect.gen(function* () {
        const live = join(dataDir, folder, area)
        yield* remove(`${live}.old`)
        if (yield* fs.exists(live)) yield* fs.rename(live, `${live}.old`)
        yield* fs.rename(`${live}.part`, live)
        yield* remove(`${live}.old`)
      })

    // The build itself: the relief, then the photos, each when wanted, published together
    const job = (
      area: string,
      box: Bounds,
      wanted: { readonly dem: boolean; readonly photos: boolean }
    ) =>
      Effect.gen(function* () {
        const dem = wanted.dem ? planFor(box, options.dem) : null
        const photos = wanted.photos ? planFor(box, options.photos) : null
        if ((wanted.dem && dem === null) || (wanted.photos && photos === null)) {
          return yield* refused('zone trop grande pour ses tuiles')
        }
        const total = (dem?.count ?? 0) + (photos?.count ?? 0)
        const started = yield* Clock.currentTimeMillis
        if (dem !== null) {
          yield* set(area, { phase: 'relief', done: 0, total, error: null })
          yield* part('terrain', area, box, dem, reliefTile)
        }
        let photographed = false
        if (photos !== null) {
          yield* set(area, { phase: 'photos', done: dem?.count ?? 0, total, error: null })
          photographed = yield* part('ortho', area, box, photos, photoTile)
        }
        if (dem !== null) yield* publish('terrain', area)
        if (photographed) yield* publish('ortho', area)
        yield* set(area, { phase: 'done', done: total, total, error: null })
        const seconds = Math.round(((yield* Clock.currentTimeMillis) - started) / 1000)
        const relief = dem === null ? 'kept' : `z${dem.minzoom}-${dem.maxzoom}, ${dem.count} tiles`
        const photo =
          photos === null
            ? 'kept'
            : photographed
              ? `z${photos.minzoom}-${photos.maxzoom}, ${photos.count} tiles asked`
              : 'none at IGN'
        yield* Effect.logInfo(
          `areas: ${area} built in ${seconds} s, relief ${relief}, photos ${photo}`
        )
      }).pipe(
        one.withPermits(1),
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* remove(join(dataDir, 'terrain', `${area}.part`)).pipe(Effect.ignore)
            yield* remove(join(dataDir, 'ortho', `${area}.part`)).pipe(Effect.ignore)
            const failure = Option.getOrUndefined(Cause.findErrorOption(cause))
            const message = failure === undefined ? Cause.pretty(cause) : failure.message
            yield* Ref.update(progress, (all) => {
              const current = all.get(area)
              return new Map(all).set(area, {
                area,
                phase: 'failed',
                done: current?.done ?? 0,
                total: current?.total ?? 0,
                error: message.slice(0, 300),
              })
            })
            yield* Effect.logError(`areas: ${area} failed`, cause)
          })
        )
      )

    const build = Effect.fn('Areas.build')(function* (area: string, bbox: Bounds) {
      const current = (yield* Ref.get(progress)).get(area)
      if (current !== undefined && building(current.phase)) return current
      // What no local area holds yet: the relief, the photos, or both
      const dem = demFor(yield* terrain.areas, bbox).area === null
      const photos = orthoFor(yield* terrain.photos, bbox) === null
      const queued: AreaProgress = {
        area,
        phase: dem || photos ? 'queued' : 'done',
        done: 0,
        total: 0,
        error: null,
      }
      yield* set(area, queued)
      if (dem || photos) {
        yield* FiberMap.run(jobs, area, { onlyIfMissing: true })(
          job(area, areaBox(bbox), { dem, photos })
        )
      }
      return queued
    })

    const read = (area: string) => Effect.map(Ref.get(progress), (all) => all.get(area) ?? null)

    return Areas.of({ build, progress: read })
  })

export class Areas extends Context.Service<
  Areas,
  {
    // Starts downloading the area around a box (a course's, a run's), in the background: the
    // relief and the photos no local area holds yet, nothing when every one is there (done at
    // once) or when that area is being built already (its progress then)
    readonly build: (area: string, bbox: Bounds) => Effect.Effect<AreaProgress>
    // How the area's last build since the server started goes, none without one
    readonly progress: (area: string) => Effect.Effect<AreaProgress | null>
  }
>()('garmin/Areas') {
  static readonly layer = Layer.effect(Areas, makeAreas(DEFAULTS))
}
