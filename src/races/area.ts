import { createHash } from 'node:crypto'

import { ELEVATION_RANGE } from './gpx.ts'
import { AWS, type Bounds, putTerrarium, type Raster, tileOf } from './terrarium.ts'

// An area of map tiles downloaded from IGN's open Géoplateforme (Licence Ouverte 2.0, no key),
// without I/O: its name, its box around a course or a run, the tiles and zooms to fetch, IGN's
// addresses, and IGN's elevation answer turned into a terrarium tile. areas.ts fetches and writes.

const SIZE = 256

// A served area's name (terrarium.ts's guard): a race's course, or a past run's track
const MAX_NAME = 32
export const raceArea = (slug: string) => {
  const name = `race-${slug}`
  if (name.length <= MAX_NAME) return name
  // A long slug cut, and told apart from its cousins (next year's edition) by its hash
  const hash = createHash('sha256').update(slug).digest('hex').slice(0, 6)
  return `race-${slug.slice(0, MAX_NAME - 12).replace(/-+$/u, '')}-${hash}`
}
export const runArea = (activityId: number) => `run-${activityId}`

const KM_PER_DEGREE = 111.32
// Around the box, each side: 30 % of its longer side, between 2 and 5 km. The camera tilts to 62°
// and turns around the course: the ground it sees past the course is the area's too. Past 5 km
// a big ultra's box would spend a zoom of its budget on the far ground alone.
const MARGIN_KM = { min: 2, max: 5 }
const MARGIN_SHARE = 0.3

// Outward to 1e-4° (11 m at most), so tiles.json reads plainly
const down = (value: number) => Math.floor(value * 1e4) / 1e4
const up = (value: number) => Math.ceil(value * 1e4) / 1e4

// The area's box: the course's or the run's, with its margin
export const areaBox = ([west, south, east, north]: Bounds): Bounds => {
  const cos = Math.cos((((south + north) / 2) * Math.PI) / 180)
  const wide = (east - west) * KM_PER_DEGREE * cos
  const tall = (north - south) * KM_PER_DEGREE
  const margin = Math.min(
    MARGIN_KM.max,
    Math.max(MARGIN_KM.min, MARGIN_SHARE * Math.max(wide, tall))
  )
  const dLat = margin / KM_PER_DEGREE
  const dLon = margin / (KM_PER_DEGREE * cos)
  return [
    down(Math.max(-180, west - dLon)),
    down(Math.max(-85, south - dLat)),
    up(Math.min(180, east + dLon)),
    up(Math.min(85, north + dLat)),
  ]
}

// The tiles of zoom z over a box, as a rectangle of x and y (inclusive)
export interface TileRange {
  readonly z: number
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
}

export const tileRange = ([west, south, east, north]: Bounds, z: number): TileRange => {
  const nw = tileOf({ lat: north, lon: west }, z)
  const se = tileOf({ lat: south, lon: east }, z)
  return { z, x0: nw.x, x1: se.x, y0: nw.y, y1: se.y }
}

export const tileCount = ({ x0, x1, y0, y1 }: TileRange) => (x1 - x0 + 1) * (y1 - y0 + 1)

export interface Tile {
  readonly z: number
  readonly x: number
  readonly y: number
}

export const tilesOf = (ranges: ReadonlyArray<TileRange>): Array<Tile> =>
  ranges.flatMap(({ z, x0, x1, y0, y1 }) =>
    Array.from({ length: y1 - y0 + 1 }, (_, dy) =>
      Array.from({ length: x1 - x0 + 1 }, (_, dx) => ({ z, x: x0 + dx, y: y0 + dy }))
    ).flat()
  )

// How far a kind of tile goes: from minzoom to maxzoom at most, and how many tiles in all
export interface Budget {
  readonly minzoom: number
  readonly maxzoom: number
  readonly tiles: number
}

// The relief to z15 (3.3 m a pixel at 46° N; RGE ALTI is 1 to 5 m), 1 500 tiles at most (a
// marathon's box reaches z15, a 170 km ultra's z14). MapLibre draws past maxzoom from it.
export const DEM_BUDGET: Budget = { minzoom: 8, maxzoom: 15, tiles: 1500 }
// The photos to z16 (1.7 m a pixel), 5 000 tiles at most (about 90 MB)
export const PHOTO_BUDGET: Budget = { minzoom: 8, maxzoom: 16, tiles: 5000 }

// The tiles of an area, zoom by zoom
export interface Plan {
  readonly minzoom: number
  readonly maxzoom: number
  readonly ranges: ReadonlyArray<TileRange>
  readonly count: number
}

// From the budget's minzoom up to the highest zoom whose tiles, every zoom counted together, stay
// within it; null when even the minzoom's alone are over (a box the size of a country)
export const planFor = (box: Bounds, budget: Budget): Plan | null => {
  const ranges: Array<TileRange> = []
  let count = 0
  for (let z = budget.minzoom; z <= budget.maxzoom; z += 1) {
    const range = tileRange(box, z)
    if (count + tileCount(range) > budget.tiles) break
    ranges.push(range)
    count += tileCount(range)
  }
  const top = ranges.at(-1)
  return top === undefined ? null : { minzoom: budget.minzoom, maxzoom: top.z, ranges, count }
}

// Web Mercator's half-width (m): EPSG:3857 bounds of an XYZ tile, so IGN's pixels are the tile's
const HALF = 20_037_508.342789244
export const mercatorBounds = ({ z, x, y }: Tile): Bounds => {
  const size = (2 * HALF) / 2 ** z
  return [-HALF + x * size, HALF - (y + 1) * size, -HALF + (x + 1) * size, HALF - y * size]
}

// RGE ALTI (1 to 5 m, France and its overseas departments), as raw float32: −99999 where none
export const ignElevationUrl = (tile: Tile) =>
  `https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=&FORMAT=image/x-bil;bits=32&CRS=EPSG:3857&BBOX=${mercatorBounds(tile).join(',')}&WIDTH=${SIZE}&HEIGHT=${SIZE}`

// BD ORTHO in Web Mercator (the same XYZ grid as OSM's): a JPEG, or 404 where IGN has none
export const ignPhotoUrl = ({ z, x, y }: Tile) =>
  `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/jpeg`

// AWS's terrarium tile at the same place: the relief where IGN has none (past the border, the sea)
export const awsUrl = ({ z, x, y }: Tile) =>
  AWS.tiles.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))

export const DEM_ATTRIBUTION = '© IGN – RGE ALTI® (Licence Ouverte 2.0)'
export const PHOTO_ATTRIBUTION = '© IGN – BD ORTHO® (Licence Ouverte 2.0)'

// IGN's BIL: 256 × 256 little-endian float32, row by row from the north-west
export const BIL_BYTES = SIZE * SIZE * 4

// Where IGN's coverage ends (a few km past the border), its resampling blends the −99999 of no
// data into the pixels beside it: −540 m, or 543 m on a 2 150 m slope above Martigny. Seen on the
// pixel next to one without data only; two are dropped, to be safe.
const EDGE = 2

// The altitudes of a BIL answer, NaN where it has none or is next to none; null when it is not
// one
export const bilMetres = (bytes: Uint8Array): Float32Array | null => {
  if (bytes.length !== BIL_BYTES) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const metres = new Float32Array(SIZE * SIZE)
  // Without data, then within EDGE of it along the row, then along the column too
  const none = new Uint8Array(SIZE * SIZE)
  for (let p = 0; p < metres.length; p += 1) {
    const value = view.getFloat32(p * 4, true)
    metres[p] = value
    if (!(value >= ELEVATION_RANGE.min && value <= ELEVATION_RANGE.max)) none[p] = 1
  }
  const spread = (from: Uint8Array, step: 1 | typeof SIZE) => {
    const to = new Uint8Array(SIZE * SIZE)
    for (let p = 0; p < to.length; p += 1) {
      if (from[p] !== 1) continue
      const along = step === 1 ? p % SIZE : Math.floor(p / SIZE)
      for (let d = Math.max(-EDGE, -along); d <= Math.min(EDGE, SIZE - 1 - along); d += 1) {
        to[p + d * step] = 1
      }
    }
    return to
  }
  const near = spread(spread(none, 1), SIZE)
  for (let p = 0; p < metres.length; p += 1) if (near[p] === 1) metres[p] = Number.NaN
  return metres
}

export const gapsIn = (metres: Float32Array) =>
  metres.reduce((n, m) => n + (Number.isNaN(m) ? 1 : 0), 0)

// A terrarium tile of IGN's altitudes, each rounded to 0.1 m (finer is noise, and the PNG deflates
// to half); a pixel without one takes the fallback's (AWS's tile at the same z/x/y) as it is. Null
// when one has none and there is no fallback.
export const terrariumOf = (metres: Float32Array, fallback: Raster | null): Raster | null => {
  const rgb = new Uint8Array(SIZE * SIZE * 3)
  for (let p = 0; p < SIZE * SIZE; p += 1) {
    const value = metres[p] ?? Number.NaN
    if (!Number.isNaN(value)) putTerrarium(rgb, p, Math.round(value * 10) / 10)
    else if (fallback === null) return null
    else rgb.set(fallback.rgb.subarray(p * 3, p * 3 + 3), p * 3)
  }
  return { width: SIZE, height: SIZE, rgb }
}

// What a photo tile must start with: a JPEG's SOI and a marker
export const isJpeg = (bytes: Uint8Array) =>
  bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

// An area's tiles.json (TileJSON 3), as terrain.ts reads it back
export const areaJson = (
  kind: 'terrain' | 'ortho',
  name: string,
  plan: Plan,
  box: Bounds,
  attribution: string
) => ({
  tilejson: '3.0.0',
  name,
  attribution,
  tiles: [`/${kind}/${name}/{z}/{x}/{y}.${kind === 'terrain' ? 'png' : 'jpg'}`],
  minzoom: plan.minzoom,
  maxzoom: plan.maxzoom,
  bounds: box,
  tileSize: SIZE,
  ...(kind === 'terrain' ? { encoding: 'terrarium' } : {}),
})
