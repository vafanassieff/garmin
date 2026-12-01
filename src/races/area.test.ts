import { describe, expect, it } from 'vitest'

import { terrariumPng } from '../../test/races.ts'

import {
  areaBox,
  BIL_BYTES,
  bilMetres,
  DEM_BUDGET,
  gapsIn,
  ignElevationUrl,
  ignPhotoUrl,
  isJpeg,
  mercatorBounds,
  PHOTO_BUDGET,
  planFor,
  raceArea,
  runArea,
  terrariumOf,
  tileCount,
  tileRange,
  tilesOf,
} from './area.ts'
import { decodePng, encodePng, orthoFile, terrainFile, terrariumAt, tileOf } from './terrarium.ts'

// A BIL answer: 256 × 256 little-endian float32 of metres(x, y)
const bil = (metres: (x: number, y: number) => number) => {
  const bytes = new Uint8Array(BIL_BYTES)
  const view = new DataView(bytes.buffer)
  for (let p = 0; p < 256 * 256; p += 1)
    view.setFloat32(p * 4, metres(p % 256, Math.floor(p / 256)), true)
  return bytes
}

describe('map areas', () => {
  it('names an area as the served paths allow, a long slug told apart from its cousins', () => {
    expect(raceArea('utmb-2026')).toBe('race-utmb-2026')
    expect(runArea(21_480_123_456)).toBe('run-21480123456')
    const a = raceArea('ultra-trail-du-mont-blanc-2026')
    const b = raceArea('ultra-trail-du-mont-blanc-2027')
    expect(a).not.toBe(b)
    for (const name of [a, b, raceArea('a'.repeat(64)), runArea(Number.MAX_SAFE_INTEGER)]) {
      expect(name.length).toBeLessThanOrEqual(32)
      expect(terrainFile(`${name}/tiles.json`)).not.toBeNull()
      expect(orthoFile(`${name}/15/1/1.jpg`)).not.toBeNull()
    }
    // A slug cut at a dash keeps no doubled one
    expect(raceArea('trail-des-aiguilles-rouges-x-2026')).toMatch(
      /^race-trail-des-aiguilles-[0-9a-f]{6}$/u
    )
    // The folder being written is never served
    expect(terrainFile(`${a}.part/tiles.json`)).toBeNull()
  })

  it('boxes a course with 2 to 5 km each side', () => {
    const kmLat = (degrees: number) => degrees * 111.32
    const kmLon = (degrees: number, lat: number) =>
      degrees * 111.32 * Math.cos((lat * Math.PI) / 180)
    // A 3 km run: 2 km each side
    const [w, s, e, n] = areaBox([2.95, 45.76, 2.98, 45.78])
    expect(kmLat(45.76 - s)).toBeCloseTo(2, 1)
    expect(kmLat(n - 45.78)).toBeCloseTo(2, 1)
    expect(kmLon(2.95 - w, 45.77)).toBeCloseTo(2, 1)
    expect(kmLon(e - 2.98, 45.77)).toBeCloseTo(2, 1)
    // Paris's marathon, 15 km wide: 30 % of it
    const paris = areaBox([2.22, 48.83, 2.42, 48.88])
    expect(kmLat(48.83 - paris[1])).toBeCloseTo(0.3 * kmLon(0.2, 48.855), 1)
    // A 170 km ultra round Mont Blanc, 45 km wide: 5 km
    const utmb = areaBox([6.75, 45.75, 7.2, 46.05])
    expect(kmLat(45.75 - utmb[1])).toBeCloseTo(5, 1)
  })

  it('counts the tiles over a box', () => {
    // Chamonix at zoom 13 (terrarium.test.ts): one tile around its point
    const { x, y } = tileOf({ lat: 45.9237, lon: 6.8694 }, 13)
    const one = tileRange([6.8694, 45.9237, 6.8694, 45.9237], 13)
    expect(one).toEqual({ z: 13, x0: x, x1: x, y0: y, y1: y })
    expect(tileCount(one)).toBe(1)
    const range = tileRange([6.8, 45.9, 6.95, 46], 14)
    expect(tileCount(range)).toBe((range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1))
    expect(tilesOf([one, range])).toHaveLength(1 + tileCount(range))
    expect(tilesOf([one])).toEqual([{ z: 13, x, y }])
  })

  it('goes as deep as the budget allows: a marathon to z15 and z16, an ultra one zoom less', () => {
    const marathon = areaBox([6.85, 45.88, 7, 46])
    expect(planFor(marathon, DEM_BUDGET)).toMatchObject({ minzoom: 8, maxzoom: 15 })
    expect(planFor(marathon, PHOTO_BUDGET)).toMatchObject({ minzoom: 8, maxzoom: 16 })
    const ultra = areaBox([6.75, 45.75, 7.2, 46.05])
    const dem = planFor(ultra, DEM_BUDGET)
    expect(dem).toMatchObject({ minzoom: 8, maxzoom: 14 })
    expect(planFor(ultra, PHOTO_BUDGET)).toMatchObject({ maxzoom: 15 })
    // Every zoom from 8 counted together, within the budget
    expect(dem?.ranges.map((r) => r.z)).toEqual([8, 9, 10, 11, 12, 13, 14])
    expect(dem?.count).toBe(dem?.ranges.reduce((sum, r) => sum + tileCount(r), 0))
    expect(dem?.count).toBeLessThanOrEqual(DEM_BUDGET.tiles)
    // A country's box is refused, not built at z8 alone
    expect(planFor([-5, 42, 8, 51], { minzoom: 8, maxzoom: 15, tiles: 100 })).toBeNull()
  })

  it("asks IGN for an XYZ tile's exact Web Mercator bounds", () => {
    expect(mercatorBounds({ z: 0, x: 0, y: 0 })).toEqual([
      -20_037_508.342789244, -20_037_508.342789244, 20_037_508.342789244, 20_037_508.342789244,
    ])
    // Puy de Dôme's summit, z15
    const url = new URL(ignElevationUrl({ z: 15, x: 16_653, y: 11_687 }))
    expect(url.searchParams.get('BBOX')).toBe(
      '328984.96973939985,5743172.5572350025,330207.9621919617,5744395.549687566'
    )
    expect(url.searchParams.get('CRS')).toBe('EPSG:3857')
    expect(url.searchParams.get('FORMAT')).toBe('image/x-bil;bits=32')
    const photo = new URL(ignPhotoUrl({ z: 16, x: 33_307, y: 23_375 }))
    expect([...photo.searchParams.entries()]).toEqual(
      expect.arrayContaining([
        ['TILEMATRIX', '16'],
        ['TILEROW', '23375'],
        ['TILECOL', '33307'],
        ['TILEMATRIXSET', 'PM'],
      ])
    )
  })

  it("turns IGN's altitudes into a terrarium tile, to 0.1 m", () => {
    const metres = bilMetres(bil((x, y) => 948 + x * 2.0371 + y * 0.013))
    if (metres === null) throw new Error('not a BIL')
    expect(gapsIn(metres)).toBe(0)
    const raster = terrariumOf(metres, null)
    if (raster === null) throw new Error('no raster')
    const read = decodePng(encodePng(raster))
    if (read === null) throw new Error('not decoded')
    for (const [x, y] of [
      [0, 0],
      [100, 37],
      [255, 255],
    ] as const) {
      const expected = Math.round((948 + x * 2.0371 + y * 0.013) * 10) / 10
      expect(terrariumAt(read, x + 0.5, y + 0.5)).toBeCloseTo(expected, 2)
    }
    expect(bilMetres(new Uint8Array(1000))).toBeNull()
  })

  it("fills IGN's no-data pixels (past the border) from AWS's tile", () => {
    // The Swiss half of the tile has no RGE ALTI
    const metres = bilMetres(bil((x) => (x < 128 ? -99_999 : 1500.04)))
    if (metres === null) throw new Error('not a BIL')
    // The Swiss half, and the two French columns beside it (see the next test)
    expect(gapsIn(metres)).toBe(130 * 256)
    expect(terrariumOf(metres, null)).toBeNull()
    const aws = decodePng(terrariumPng((x, y) => 600 + x + y))
    const raster = terrariumOf(metres, aws)
    if (raster === null) throw new Error('no raster')
    const read = decodePng(encodePng(raster))
    if (read === null) throw new Error('not decoded')
    expect(terrariumAt(read, 10.5, 20.5)).toBeCloseTo(630, 2)
    expect(terrariumAt(read, 200.5, 20.5)).toBeCloseTo(1500, 2)
  })

  it("drops IGN's pixels blended with its no-data, where its coverage ends", () => {
    // No data past x = 100; beside it, the blends IGN serves: one out of range, one in range but
    // 1 600 m too low
    const metres = bilMetres(
      bil((x, y) => (x > 100 ? -99_999 : x === 100 ? -540 : x === 99 && y === 7 ? 543 : 2150))
    )
    if (metres === null) throw new Error('not a BIL')
    expect(metres[7 * 256 + 99]).toBeNaN()
    expect(metres[7 * 256 + 98]).toBeNaN()
    expect(metres[7 * 256 + 97]).toBe(2150)
    // Down the column too: a hole in the middle takes its 5 × 5 square
    const hole = bilMetres(bil((x, y) => (x === 50 && y === 50 ? -99_999 : 300)))
    if (hole === null) throw new Error('not a BIL')
    expect(gapsIn(hole)).toBe(25)
    expect(hole[48 * 256 + 48]).toBeNaN()
    expect(hole[47 * 256 + 50]).toBe(300)
    // AWS fills them all
    const aws = decodePng(terrariumPng(() => 2140))
    const raster = terrariumOf(metres, aws)
    if (raster === null) throw new Error('no raster')
    expect(terrariumAt(raster, 99.5, 7.5)).toBeCloseTo(2140, 2)
    expect(terrariumAt(raster, 50.5, 7.5)).toBeCloseTo(2150, 2)
  })

  it('knows a JPEG from an error page', () => {
    expect(isJpeg(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(true)
    expect(isJpeg(new TextEncoder().encode('<ExceptionReport>'))).toBe(false)
    expect(isJpeg(new Uint8Array())).toBe(false)
  })
})
