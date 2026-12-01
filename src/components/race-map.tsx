import type { GeoJSONSource, MapMovementEvent, MapTouchEvent, MapWheelEvent } from 'maplibre-gl'
import { useEffect, useRef, useState } from 'react'

import type { Bounds, Dem, Ortho } from '../races/terrarium.ts'

import {
  followCamera,
  type Ground,
  groundOf,
  middle,
  type Mode,
  type Motion,
  orbitCamera,
  pressed,
  RELIEF,
  reliefStops,
  SHADING,
  touchMovesMap,
  wheelMovesMap,
} from './race-scene.ts'

// A race's course in 3D, on its elevation tiles (MapLibre GL, in the browser only: loaded once the
// page is there, never during server rendering). No basemap vendor, no key: IGN's aerial photos of
// the area, served by this app, draped on the relief and lightly shaded; or, at the visitor's
// choice and wherever there are no photos, the same tiles tinted by altitude over the course's own
// range and shaded from three directions. On either, the route colored by grade on a dark casing,
// its segment cuts, aid stations and cutoffs; a flight along it, an orbit around it and turns of
// 22.5° (step by step when the visitor asks for less motion).

// A course point: longitude, latitude, altitude (m), metres from the start, predicted seconds
export type TrackPoint = readonly [number, number, number, number, number | null]

export interface MapMark {
  readonly km: number
  readonly label: string
  readonly kind: 'aid' | 'cutoff'
}

type MapLibre = typeof import('maplibre-gl')
type MapInstance = InstanceType<MapLibre['Map']>

const EXAGGERATION = 1.3
// The photos' shading: the slopes away from the sun darkened by a third at most. Enough for the
// couloirs and ridges to read at Chamonix; at half, the photo lost an eighth of its brightness
const PHOTO_SHADOW = 'rgba(0, 0, 0, 0.35)'
// The tint and the shading read tiles up to z14: finer LiDAR only adds speckle
const RELIEF_MAXZOOM = 14
// A ↺/↻ press, and an Orbite press under reduced motion (°)
const TURN = 22.5
const ORBIT_STEP = 45
// The layers of the photos, hidden on the relief
const PHOTO_LAYERS = ['photos', 'photo-shade'] as const
// Where the visitor's ground is remembered, per browser
const GROUND_KEY = 'garmin.race-map.ground'
// On a touch screen one finger scrolls the page over the map and two move it: MapLibre's own
// help, in French
const GESTURES_FR = {
  'CooperativeGesturesHandler.WindowsHelpText': 'Ctrl + molette pour zoomer la carte',
  'CooperativeGesturesHandler.MacHelpText': '⌘ + molette pour zoomer la carte',
  'CooperativeGesturesHandler.MobileHelpText': 'Deux doigts pour déplacer la carte',
}
// The flight: 12 s a 10 km, between 20 s and 2 min
const flightMs = (km: number) => Math.min(120_000, Math.max(20_000, km * 1200))

// A CSS token's value on the page (MapLibre takes colors, not variables)
const token = (element: Element, name: string, fallback: string) =>
  getComputedStyle(element).getPropertyValue(name).trim() || fallback

// The ground the visitor chose last, none when never chosen or the storage is blocked (a private
// window, site data refused)
const storedGround = () => {
  try {
    return window.localStorage.getItem(GROUND_KEY)
  } catch {
    return null
  }
}

// The ground chosen, remembered when the storage lets it (else for this page only)
const storeGround = (ground: Ground) => {
  try {
    window.localStorage.setItem(GROUND_KEY, ground)
  } catch {
    // Not remembered: the map still shows it
  }
}

const visibility = (ground: Ground): 'visible' | 'none' =>
  ground === 'satellite' ? 'visible' : 'none'

// A tile URL as MapLibre's worker takes it: absolute
const absolute = (tiles: string) =>
  tiles.startsWith('/') ? `${window.location.origin}${tiles}` : tiles

// The index of the course point nearest a position (a few thousand points: a scan is enough)
const nearest = (track: ReadonlyArray<TrackPoint>, lon: number, lat: number) => {
  const scale = Math.cos((lat * Math.PI) / 180)
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (const [i, [x, y]] of track.entries()) {
    const distance = ((x - lon) * scale) ** 2 + (y - lat) ** 2
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  }
  return best
}

// The course point at a distance (km): the finish past it
export const pointAt = (track: ReadonlyArray<TrackPoint>, km: number) => {
  const i = track.findIndex((point) => point[3] >= km * 1000)
  return i === -1 ? track.length - 1 : i
}

// Each step of the course as a line with its grade (%), for the color
const routeOf = (track: ReadonlyArray<TrackPoint>) => ({
  type: 'FeatureCollection' as const,
  features: track.slice(1).map((point, i) => {
    const previous = track[i] ?? point
    const run = point[3] - previous[3]
    return {
      type: 'Feature' as const,
      properties: { grade: run > 0 ? (100 * (point[2] - previous[2])) / run : 0 },
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [previous[0], previous[1]],
          [point[0], point[1]],
        ],
      },
    }
  }),
})

const pointsOf = (track: ReadonlyArray<TrackPoint>, indices: ReadonlyArray<number>) => ({
  type: 'FeatureCollection' as const,
  features: indices.flatMap((i) => {
    const point = track[i]
    return point === undefined
      ? []
      : [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'Point' as const, coordinates: [point[0], point[1]] },
          },
        ]
  }),
})

export function RaceMap({
  track,
  cuts,
  marks,
  dem,
  ortho,
  bounds,
  hover,
  onHover,
}: {
  readonly track: ReadonlyArray<TrackPoint>
  // West, south, east, north: the course's box, the first view
  readonly bounds: Bounds
  // The course points where a segment starts
  readonly cuts: ReadonlyArray<number>
  readonly marks: ReadonlyArray<MapMark>
  readonly dem: Dem
  // The area's aerial photos, none outside every area of data/ortho
  readonly ortho: Ortho | null
  readonly hover: number | null
  readonly onHover: (index: number | null) => void
}) {
  const container = useRef<HTMLDivElement | null>(null)
  const map = useRef<MapInstance | null>(null)
  const hoverHandler = useRef(onHover)
  hoverHandler.current = onHover
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [motion, setMotion] = useState<Motion>('still')
  // The default on the server and the first render; the visitor's own once the map starts
  const [ground, setGround] = useState<Ground>(() => groundOf(null, ortho !== null))
  // The next segment cut a reduced-motion flight shows
  const cut = useRef(0)

  // The map, once: rebuilt only for another course, DEM or photos
  useEffect(() => {
    const element = container.current
    if (element === null) return
    let removed = false
    let created: MapInstance | undefined
    const start = async () => {
      const [maplibre, worker] = await Promise.all([
        import('maplibre-gl'),
        import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'),
      ])
      if (removed) return
      maplibre.setWorkerUrl(worker.default)
      const color = (name: string, fallback: string) => token(element, name, fallback)
      const first = groundOf(storedGround(), ortho !== null)
      setGround(first)
      const source = {
        type: 'raster-dem' as const,
        tiles: [absolute(dem.tiles)],
        tileSize: 256,
        encoding: 'terrarium' as const,
        minzoom: dem.minzoom,
        maxzoom: dem.maxzoom,
        attribution: dem.attribution,
        ...(dem.bounds === null
          ? {}
          : { bounds: [...dem.bounds] as [number, number, number, number] }),
      }
      const accent = color('--accent', '#0a0a0a')
      const shade = color(...SHADING.shade)
      const light = color(...SHADING.light)
      created = new maplibre.Map({
        container: element,
        maxPitch: 85,
        pitch: 62,
        bearing: -20,
        bounds: [
          [bounds[0], bounds[1]],
          [bounds[2], bounds[3]],
        ],
        fitBoundsOptions: { padding: 48 },
        attributionControl: { compact: true },
        cooperativeGestures: window.matchMedia('(pointer: coarse)').matches,
        locale: GESTURES_FR,
        style: {
          version: 8,
          sources: {
            dem: source,
            relief: { ...source, maxzoom: Math.min(dem.maxzoom, RELIEF_MAXZOOM) },
            ...(ortho === null
              ? {}
              : {
                  photos: {
                    type: 'raster' as const,
                    tiles: [absolute(ortho.tiles)],
                    tileSize: 256,
                    minzoom: ortho.minzoom,
                    maxzoom: ortho.maxzoom,
                    bounds: [...ortho.bounds] as [number, number, number, number],
                    attribution: ortho.attribution,
                  },
                }),
            route: { type: 'geojson', data: routeOf(track) },
            cuts: { type: 'geojson', data: pointsOf(track, cuts) },
            cursor: { type: 'geojson', data: pointsOf(track, []) },
          },
          layers: [
            {
              id: 'ground',
              type: 'background',
              paint: { 'background-color': color('--page', '#f5f5f3') },
            },
            {
              id: 'tint',
              type: 'color-relief',
              source: 'relief',
              paint: {
                'color-relief-color': [
                  'interpolate',
                  ['linear'],
                  ['elevation'],
                  ...reliefStops(
                    track.map((point) => point[2]),
                    RELIEF.map(([name, hex]) => color(name, hex))
                  ),
                ],
              },
            },
            {
              id: 'relief',
              type: 'hillshade',
              source: 'relief',
              paint: {
                // Three suns fixed on the map, north-west the strongest: no relief inverted when it turns
                'hillshade-method': 'multidirectional',
                'hillshade-illumination-anchor': 'map',
                'hillshade-illumination-direction': [270, 315, 0],
                'hillshade-illumination-altitude': [35, 45, 35],
                'hillshade-shadow-color': [shade, shade, shade],
                'hillshade-highlight-color': [light, light, light],
                'hillshade-exaggeration': 0.3,
              },
            },
            // The photos over the tint: past their bounds, and in a tile IGN has no photo of (the
            // Swiss corner of tar), the relief shows through
            ...(ortho === null
              ? []
              : [
                  {
                    id: 'photos',
                    type: 'raster' as const,
                    source: 'photos',
                    layout: { visibility: visibility(first) },
                    paint: { 'raster-fade-duration': 150 },
                  },
                  {
                    // A light shading on the photos, from the north-west only, its highlights none:
                    // the slopes read without the photo going grey
                    id: 'photo-shade',
                    type: 'hillshade' as const,
                    source: 'relief',
                    layout: { visibility: visibility(first) },
                    paint: {
                      'hillshade-illumination-anchor': 'map' as const,
                      'hillshade-illumination-direction': 315,
                      'hillshade-shadow-color': PHOTO_SHADOW,
                      'hillshade-highlight-color': 'rgba(255, 255, 255, 0)',
                      'hillshade-accent-color': 'rgba(0, 0, 0, 0)',
                      'hillshade-exaggeration': 0.35,
                    },
                  },
                ]),
            {
              id: 'route-glow',
              type: 'line',
              source: 'route',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': accent,
                'line-width': 12,
                'line-blur': 8,
                'line-opacity': 0.12,
              },
            },
            {
              // The page's paper under every mark, so the halo and the ground never touch the grade
              // colors. On the relief, src/styles.test.ts checks each mark at 3:1 on every ground
              // color; the photos have no palette to check, any color under the sun, so there this
              // casing is the whole contrast: 1.5 px of --page each side of the line, at least
              // 3:1 against every grade color whatever the photo underneath
              id: 'route-casing',
              type: 'line',
              source: 'route',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: { 'line-color': color('--page', '#f5f5f3'), 'line-width': 7 },
            },
            {
              id: 'route',
              type: 'line',
              source: 'route',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-width': 4,
                // Down teal, flat plum, up ochre, steep orange: the theme's series and status tokens
                'line-color': [
                  'interpolate',
                  ['linear'],
                  ['get', 'grade'],
                  -12,
                  color('--series-1', '#0f6b67'),
                  -3,
                  color('--series-3', '#a3307f'),
                  3,
                  color('--series-3', '#a3307f'),
                  10,
                  color('--warning-ink', '#8a5a00'),
                  20,
                  color('--critical', '#b5370b'),
                ],
              },
            },
            {
              id: 'cuts',
              type: 'circle',
              source: 'cuts',
              paint: {
                'circle-radius': 4,
                'circle-color': color('--page', '#f5f5f3'),
                'circle-stroke-color': accent,
                'circle-stroke-width': 2,
              },
            },
            {
              id: 'cursor',
              type: 'circle',
              source: 'cursor',
              paint: {
                'circle-radius': 7,
                'circle-color': accent,
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
              },
            },
          ],
          terrain: { source: 'dem', exaggeration: EXAGGERATION },
          sky: {
            'sky-color': color('--page', '#f5f5f3'),
            'horizon-color': color('--grid', '#e2e2de'),
            'fog-color': color('--page', '#f5f5f3'),
            'sky-horizon-blend': 0.6,
            'horizon-fog-blend': 0.7,
            'fog-ground-blend': 0.75,
            'atmosphere-blend': 0.6,
          },
        },
      })
      created.addControl(new maplibre.NavigationControl({ visualizePitch: true }), 'top-right')
      created.addControl(
        new maplibre.TerrainControl({ source: 'dem', exaggeration: EXAGGERATION }),
        'top-right'
      )
      created.addControl(new maplibre.FullscreenControl(), 'top-right')
      for (const mark of marks) {
        const point = track[pointAt(track, mark.km)]
        if (point === undefined) continue
        const label = document.createElement('div')
        label.className = `race-marker ${mark.kind}`
        label.textContent = mark.label
        new maplibre.Marker({ element: label, anchor: 'bottom' })
          .setLngLat([point[0], point[1]])
          .addTo(created)
      }
      const live = created
      live.on('mousemove', 'route', (event) => {
        hoverHandler.current(nearest(track, event.lngLat.lng, event.lngLat.lat))
      })
      live.on('mouseleave', 'route', () => hoverHandler.current(null))
      live.on('load', () => setState('ready'))
      live.on('error', (event) => console.warn('race map', event.error))
      map.current = live
    }
    // MapLibre, the elevation and the photos only once the map nears the screen (mobile data)
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        near.disconnect()
        start().catch((error: unknown) => {
          console.warn('race map', error)
          setState('failed')
        })
      },
      { rootMargin: '200px' }
    )
    near.observe(element)
    return () => {
      near.disconnect()
      removed = true
      created?.remove()
      map.current = null
    }
  }, [track, cuts, marks, dem, ortho, bounds])

  // The ground chosen, on the live map: the photos shown or hidden, nothing rebuilt
  useEffect(() => {
    const live = map.current
    if (state !== 'ready' || live === null) return
    for (const id of PHOTO_LAYERS) {
      if (live.getLayer(id) !== undefined)
        live.setLayoutProperty(id, 'visibility', visibility(ground))
    }
  }, [ground, state])

  const choose = (next: Ground) => {
    setGround(next)
    storeGround(next)
  }

  // The cursor where the profile (or the flight) points
  useEffect(() => {
    if (state !== 'ready') return
    map.current
      ?.getSource<GeoJSONSource>('cursor')
      ?.setData(pointsOf(track, hover === null ? [] : [hover]))
      .catch((error: unknown) => console.warn('race map', error))
  }, [hover, state, track])

  // Point i of the course on the map: the camera there, the profile's cursor on it
  const follow = (live: MapInstance, i: number) => {
    const camera = followCamera(track, i)
    if (camera === null) return
    live.jumpTo(camera)
    hoverHandler.current(i)
  }

  // A frame of the orbit `elapsed` ms in: around the course's centre, never finished
  const orbitFrames = (live: MapInstance) => {
    const from = live.getCenter().toArray()
    const to = middle(bounds)
    const start = live.getBearing()
    return (elapsed: number) => {
      live.jumpTo(orbitCamera(from, to, start, elapsed))
      return false
    }
  }

  // A frame of the flight `elapsed` ms in: along the course behind the runner, finished at the end
  const flightFrames = (live: MapInstance) => {
    const duration = flightMs((track.at(-1)?.[3] ?? 0) / 1000)
    return (elapsed: number) => {
      const progress = Math.min(1, elapsed / duration)
      follow(live, Math.round(progress * (track.length - 1)))
      return progress === 1
    }
  }

  // The flight or the orbit: one frame loop, stopped at once by the visitor's own hand
  useEffect(() => {
    const live = map.current
    if (motion === 'still') return
    if (live === null) {
      setMotion('still')
      return
    }
    const advance = motion === 'orbit' ? orbitFrames(live) : flightFrames(live)
    // From the first frame's own timestamp, so never negative
    let started: number | undefined
    let id = requestAnimationFrame(function frame(now) {
      started ??= now
      if (advance(now - started)) setMotion('still')
      else id = requestAnimationFrame(frame)
    })
    const halt = () => {
      cancelAnimationFrame(id)
      setMotion('still')
    }
    // A click, or a gesture MapLibre acts on, stops the flight or the orbit; a one-finger scroll
    // (or a plain wheel) under cooperative gestures does not
    const cooperative = () => live.cooperativeGestures.isEnabled()
    const grab = (event: MapTouchEvent) => {
      if (touchMovesMap(cooperative(), event.originalEvent.touches.length)) halt()
    }
    const spin = ({ originalEvent: wheel }: MapWheelEvent) => {
      const bypassed = live.cooperativeGestures.isBypassed(wheel)
      if (wheelMovesMap(cooperative(), wheel.ctrlKey, bypassed)) halt()
    }
    // Keys, the compass and the zoom buttons move the map with their event; our own frames without
    const interrupt = (event: MapMovementEvent) => {
      if (event.originalEvent !== undefined) halt()
    }
    live.on('mousedown', halt)
    live.on('touchstart', grab)
    live.on('wheel', spin)
    live.on('movestart', interrupt)
    return () => {
      cancelAnimationFrame(id)
      live.off('mousedown', halt)
      live.off('touchstart', grab)
      live.off('wheel', spin)
      live.off('movestart', interrupt)
    }
    // The setup's deps: a rebuilt map stops the motion (the rerun finds no map)
  }, [motion, track, cuts, marks, dem, ortho, bounds])

  // A mode's step under reduced motion: the flight's next segment cut, or the orbit's next 45°
  const step = (live: MapInstance, mode: Mode) => {
    if (mode === 'flight') {
      follow(live, cuts[cut.current % Math.max(1, cuts.length)] ?? 0)
      cut.current += 1
    } else {
      live.easeTo({ center: [...middle(bounds)], bearing: live.getBearing() + ORBIT_STEP })
    }
  }

  const press = (mode: Mode) => {
    const live = map.current
    if (live === null) return
    const next = pressed(
      motion,
      mode,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
    if (next === 'step') step(live, mode)
    else setMotion(next)
  }

  // A turn of `degrees`, instant under reduced motion (MapLibre's own easeTo rule)
  const turn = (degrees: number) => {
    setMotion('still')
    map.current?.easeTo({ bearing: map.current.getBearing() + degrees })
  }

  return (
    <>
      <div className="race-map">
        <div
          ref={container}
          className="race-map-canvas"
          role="region"
          aria-label="Carte 3D du parcours : glisser pour déplacer, clic droit ou Ctrl pour incliner et tourner, Maj + flèches pour pivoter ; au tactile, deux doigts pour déplacer, zoomer et pivoter, trois pour incliner"
        />
        {state === 'failed' ? (
          <p className="note">
            La carte 3D n'a pas pu s'afficher (WebGL indisponible ?). Le profil et le plan restent
            là.
          </p>
        ) : null}
        <div className="race-map-bar">
          <button
            type="button"
            className="hud-button"
            onClick={() => press('flight')}
            disabled={state !== 'ready' || track.length < 2}
          >
            {motion === 'flight' ? '■ Stop' : '▶ Survoler le parcours'}
          </button>
          <button
            type="button"
            className="hud-button turn"
            aria-label="Pivoter de 22,5° à gauche"
            onClick={() => turn(-TURN)}
            disabled={state !== 'ready'}
          >
            ↺
          </button>
          <button
            type="button"
            className="hud-button turn"
            aria-label="Pivoter de 22,5° à droite"
            onClick={() => turn(TURN)}
            disabled={state !== 'ready'}
          >
            ↻
          </button>
          <button
            type="button"
            className="hud-button"
            onClick={() => press('orbit')}
            disabled={state !== 'ready'}
          >
            {motion === 'orbit' ? '■ Arrêter l’orbite' : '◎ Orbite'}
          </button>
          {ortho === null ? null : (
            <div className="hud-toggle" role="group" aria-label="Fond de carte">
              {(
                [
                  ['satellite', 'Satellite'],
                  ['relief', 'Relief'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="hud-button"
                  aria-pressed={ground === value}
                  onClick={() => choose(value)}
                  disabled={state !== 'ready'}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <span className="hud-legend" aria-hidden="true">
            <i style={{ background: 'var(--series-1)' }} /> descente
            <i style={{ background: 'var(--series-3)' }} /> plat
            <i style={{ background: 'var(--warning-ink)' }} /> montée
            <i style={{ background: 'var(--critical)' }} /> raide
          </span>
        </div>
      </div>
      {/* One wording per pointer, swapped in CSS (pointer: coarse): the map renders on the server */}
      <p className="race-map-hint">
        <span className="hint-mouse">
          Clic droit + glisser (ou Ctrl + glisser) : pivoter et incliner · Maj + ← → sur la carte
          sélectionnée
        </span>
        <span className="hint-touch">
          Deux doigts : déplacer, zoomer, pivoter · trois doigts : incliner
        </span>{' '}
        · la boussole remet le nord et à plat
      </p>
    </>
  )
}
