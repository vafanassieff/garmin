import type { Point } from './polyline.ts'
import { advancing, cumulative, interpolate, positions, profileOf, STEP_M } from './races/course.ts'
import { type Bounds, boundsOf } from './races/terrarium.ts'
import type { SamplePoint } from './tools.ts'

// A past activity's route for the 3D map (components/race-map.tsx), without I/O: its stored route
// (lat/lon only, simplified) resampled every STEP_M as a race's course is, each point given the
// metres, the altitude and the time the watch recorded at that distance. The samples carry no
// position and the route no distance: the route is measured, then stretched onto the samples'
// distance. Nothing is fetched for it (the altitudes are the watch's, not a DEM's).

// Longitude, latitude, altitude (m), metres from the start, seconds from the start (null when the
// samples have no distance): the race map's TrackPoint
export type ActivityTrackPoint = readonly [number, number, number, number, number | null]

export interface ActivityTrack {
  readonly track: ReadonlyArray<ActivityTrackPoint>
  // West, south, east, north: the map's first view
  readonly bounds: Bounds
}

const round = (value: number, digits: number) => {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

// The route and the samples → the track; null for a route of fewer than 2 distinct points (an
// indoor activity has none)
export const activityTrack = (
  route: ReadonlyArray<Point>,
  samples: ReadonlyArray<SamplePoint>
): ActivityTrack | null => {
  const fixes = route.map(([lat, lon]) => ({ lat, lon }))
  const measured = cumulative(fixes)
  const kept = advancing(measured)
  if (kept.length < 2) return null
  const routeD = kept.map((i) => measured[i] ?? 0)
  const total = routeD.at(-1) ?? 0
  const along = (pick: (fix: { lat: number; lon: number }) => number) =>
    kept.map((i) => pick(fixes[i] ?? { lat: 0, lon: 0 }))
  const lats = along((fix) => fix.lat)
  const lons = along((fix) => fix.lon)

  // The samples that moved forward, by the distance the watch measured
  const measuredSamples = samples.filter(
    (sample): sample is SamplePoint & { distance: number } => sample.distance !== null
  )
  const sampleD = measuredSamples.map((sample) => sample.distance)
  const forward = advancing(sampleD).map((i) => measuredSamples[i])
  const forwardD = forward.map((sample) => sample?.distance ?? 0)
  const forwardT = forward.map((sample) => sample?.t ?? 0)
  const watchTotal = forwardD.at(-1) ?? 0
  // The simplified route is a little shorter than the watch's distance: stretched onto it
  const stretch = forward.length >= 2 && watchTotal > 0 ? watchTotal / total : 1
  // Altitudes as a race's profile has them: gap-filled and smoothed every STEP_M
  const profile = profileOf(
    sampleD,
    measuredSamples.map((sample) => sample.alt)
  )
  const profileD = profile?.map((point) => point.d) ?? []
  const profileEle = profile?.map((point) => point.ele) ?? []

  const track = positions(total, STEP_M).map((x): ActivityTrackPoint => {
    const metres = x * stretch
    return [
      round(interpolate(routeD, lons, x), 6),
      round(interpolate(routeD, lats, x), 6),
      profile === null ? 0 : round(interpolate(profileD, profileEle, metres), 1),
      Math.round(metres),
      forward.length >= 2 ? Math.round(interpolate(forwardD, forwardT, metres)) : null,
    ]
  })
  return { track, bounds: boundsOf(fixes) }
}
