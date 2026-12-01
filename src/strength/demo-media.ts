import { join } from 'node:path'

import { Config, Context, Effect, FileSystem, Layer, Option, Schema, Semaphore } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { writeAtomic } from '../files.ts'
import { body } from '../http-body.ts'

import { type AnimatedKey, CLIPS, isAnimated } from './demos.ts'

// The exercises' animations (demos.ts), fetched from Garmin's public catalog the first time one is
// asked, then kept in data/demos/<CATEGORY>/<EXERCISE>/ and served from there: its clip list
// (clips.json, from the French detail page), each clip's video and its still. Nothing of the user's
// goes to Garmin: an exercise's name only. Like the map tiles, the backup leaves them out.

const DETAIL = 'https://connect.garmin.com/web-data/exercises/fr-FR'
const MEDIA = 'https://connectvideo.garmin.com'
const DETAIL_BYTES = 512 * 1024
const MEDIA_BYTES = 24 * 1024 * 1024
// A generic client name: no contact details in the requests
const AGENT = 'Jarvis/1.0'

export class DemoError extends Schema.TaggedError<DemoError>()('DemoError', {
  message: Schema.String,
}) {}

// A media path of the detail page: /msn-workout/Strength/S_026-C2.mp4
const MediaPath = Schema.String.check(
  Schema.isPattern(/^\/msn-workout\/[A-Za-z]{1,20}\/[A-Za-z0-9_-]{1,40}\.(?:mp4|jpg)$/u)
)
const Detail = Schema.Struct({
  videos: Schema.Array(Schema.Struct({ thumbnail: MediaPath, video: MediaPath })),
})
const decodeDetail = Schema.decodeUnknownEffect(Schema.fromJsonString(Detail))

export type Clip = (typeof Detail.Type)['videos'][number]

// The clips in the order served: the side view (its file's letter C) first, then the others
export const orderClips = (clips: ReadonlyArray<Clip>): Array<Clip> => {
  const side = clips.findIndex((clip) => /-C\d\.mp4$/u.test(clip.video))
  return side <= 0 ? [...clips] : [clips[side] as Clip, ...clips.filter((_, i) => i !== side)]
}

// A path under /demo: <CATEGORY>/<EXERCISE>/<clip>.<mp4|jpg> of an animated exercise, else null
export const demoFile = (splat: string) => {
  const match = /^([A-Z0-9_]{1,40})\/([A-Z0-9_]{1,80})\/([0-9])\.(mp4|jpg)$/u.exec(splat)
  if (match === null) return null
  const [, category = '', exercise = '', clip = '0', kind = 'mp4'] = match
  const key = `${category}/${exercise}`
  const index = Number(clip)
  if (!isAnimated(key) || index >= CLIPS) return null
  return { key, clip: index, kind: kind as 'mp4' | 'jpg' }
}

export interface DemoBytes {
  readonly bytes: Uint8Array
  readonly type: 'video/mp4' | 'image/jpeg'
}

// A byte range asked (RFC 9110 §14.1.2): one range, its first and last byte; null for the whole
export const rangeOf = (header: string | null, size: number) => {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
  if (match === null) return null
  const [, from = '', to = ''] = match
  if (from === '' && to === '') return null
  const start = from === '' ? Math.max(0, size - Number(to)) : Number(from)
  const end = from === '' || to === '' ? size - 1 : Math.min(size - 1, Number(to))
  return start > end || start >= size ? 'unsatisfiable' : { start, end }
}

// The answer for a clip's file: the whole, or the range a video element asks (Safari asks for
// ranges only), kept a month (an animation never changes)
export const demoResponse = (found: Option.Option<DemoBytes>, rangeHeader: string | null) => {
  if (Option.isNone(found)) return new Response('Not found\n', { status: 404 })
  const { bytes, type } = found.value
  const headers = {
    'content-type': type,
    'cache-control': 'private, max-age=2592000',
    'accept-ranges': 'bytes',
  }
  const range = rangeOf(rangeHeader, bytes.length)
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${bytes.length}` },
    })
  }
  if (range === null) return new Response(new Uint8Array(bytes), { headers })
  return new Response(new Uint8Array(bytes.subarray(range.start, range.end + 1)), {
    status: 206,
    headers: {
      ...headers,
      'content-range': `bytes ${range.start}-${range.end}/${bytes.length}`,
    },
  })
}

export class DemoMedia extends Context.Service<
  DemoMedia,
  {
    // A clip's video or still, fetched from Garmin the first time; none when Garmin has no such
    // clip or cannot be reached (logged)
    readonly file: (
      key: AnimatedKey,
      clip: number,
      kind: 'mp4' | 'jpg'
    ) => Effect.Effect<Option.Option<DemoBytes>>
  }
>()('garmin/DemoMedia') {
  static readonly layer = Layer.effect(
    DemoMedia,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const http = yield* HttpClient.HttpClient
      const root = join(yield* Config.String('DATA_DIR'), 'demos')
      // Two downloads at a time, one fetch of a file however many ask for it at once
      const downloads = yield* Semaphore.make(2)

      const fetched = (url: string, max: number) =>
        Effect.gen(function* () {
          const response = yield* http.execute(
            HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader('user-agent', AGENT))
          )
          if (response.status !== 200) {
            return yield* new DemoError({ message: `${url}: HTTP ${response.status}` })
          }
          return yield* body(url, response, max)
        }).pipe(
          Effect.timeoutOrElse({
            duration: '60 seconds',
            orElse: () => Effect.fail(new DemoError({ message: `${url}: no answer in 60 s` })),
          }),
          Effect.mapError((error) =>
            error._tag === 'DemoError' ? error : new DemoError({ message: error.message })
          )
        )

      // The file at `path`, else fetched from `url` and written there first
      const kept = (path: string, url: string, max: number) =>
        fs
          .readFile(path)
          .pipe(
            Effect.catch(() =>
              downloads.withPermits(1)(
                fs
                  .readFile(path)
                  .pipe(
                    Effect.catch(() =>
                      Effect.tap(fetched(url, max), (bytes) =>
                        writeAtomic(fs, path, bytes).pipe(Effect.orDie)
                      )
                    )
                  )
              )
            )
          )

      // The exercise's clips in the order served, from its kept list, else its detail page
      const clips = (key: AnimatedKey) =>
        Effect.gen(function* () {
          const text = yield* kept(
            join(root, key, 'detail.json'),
            `${DETAIL}/${key}.json`,
            DETAIL_BYTES
          )
          const detail = yield* decodeDetail(new TextDecoder().decode(text)).pipe(
            Effect.mapError((error) => new DemoError({ message: `${key}: ${error.message}` }))
          )
          return orderClips(detail.videos)
        })

      const file = Effect.fn('DemoMedia.file')(function* (
        key: AnimatedKey,
        clip: number,
        kind: 'mp4' | 'jpg'
      ) {
        return yield* clips(key).pipe(
          Effect.flatMap((list) => {
            const chosen = list[clip]
            if (chosen === undefined) return Effect.succeedNone
            const path = kind === 'mp4' ? chosen.video : chosen.thumbnail
            return kept(join(root, key, `${clip}.${kind}`), `${MEDIA}${path}`, MEDIA_BYTES).pipe(
              Effect.map((bytes) =>
                Option.some<DemoBytes>({
                  bytes,
                  type: kind === 'mp4' ? 'video/mp4' : 'image/jpeg',
                })
              )
            )
          }),
          Effect.catch((error) =>
            Effect.as(Effect.logWarning(`demo ${key} ${clip}.${kind}`, error), Option.none())
          )
        )
      })

      return DemoMedia.of({ file })
    })
  )
}
