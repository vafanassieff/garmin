import { createFileRoute, Link } from '@tanstack/react-router'

import { api } from '#src/api/client.ts'
import { CafeCard } from '#src/components/caffeine.tsx'
import { LineChart, shortDay, StackedColumns } from '#src/components/charts.tsx'
import { dayLabel, fmt, hours, longDay, numericDay, pace, sport } from '#src/components/format.ts'
import { measureFraction, shownLimit } from '#src/components/gauge.ts'
import type { ListedRace } from '#src/races/races.ts'
import type { Morning, Period, Week } from '#src/stats.ts'
import { PLACE_LABEL } from '#src/strength/dose.ts'
import type { Burn, Light, Measure, Verdict } from '#src/today.ts'

// The dashboard, the day first: this morning (the verdict on the night, its numbers) beside today
// (the plan, started from here; the energy; the caffeine), the target races to come, the journal,
// the last 7 days and 12 weeks of training, 28 days of recovery, the latest activities; the
// Garmin connection a word in the header, a card when it needs a hand
export const Route = createFileRoute('/')({
  loader: async () => {
    const [main, races] = await Promise.all([api.web.dashboard(), api.web.races()])
    return { ...main, races }
  },
  head: () => ({ meta: [{ title: 'Garmin · stats' }] }),
  component: Dashboard,
})

const when = (iso: string | null) =>
  iso === null
    ? '–'
    : new Date(iso).toLocaleString('fr-FR', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Paris',
      })

function Delta({ now, before, unit }: { now: number; before: number; unit: string }) {
  const diff = Math.round((now - before) * 10) / 10
  if (diff === 0) return <div className="delta">= les 7 jours d'avant</div>
  return (
    <div className="delta">
      {diff > 0 ? '▲' : '▼'} {fmt(Math.abs(diff), 1)} {unit} vs les 7 jours d'avant
    </div>
  )
}

function Tile({
  label,
  value,
  unit,
  children,
}: {
  label: string
  value: string
  unit?: string
  children?: React.ReactNode
}) {
  return (
    <div className="card tile">
      <div className="label">{label}</div>
      <div className="value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      {children}
    </div>
  )
}

// The light as words too, never as a color alone
const LIGHTS: Record<
  Light,
  { readonly label: string; readonly status: string; readonly advice: string }
> = {
  green: { label: 'Feu vert', status: 'good', advice: 'La séance prévue peut se faire.' },
  orange: {
    label: 'Facile seulement',
    status: 'wait',
    advice: "Pas d'intensité aujourd'hui : footing facile, vélo, renforcement léger.",
  },
  red: {
    label: 'Repos ou très facile',
    status: 'bad',
    advice: 'Récupère : repos, marche ou vélo très tranquille.',
  },
}

type Judged = Extract<Verdict, { kind: 'judged' }>

// The gauge's measures, in ring order, outer first: the legend lists them in that order
const MEASURES = [
  { key: 'hrv', label: 'HRV', unit: 'ms', r: 66, color: 'var(--series-1)' },
  { key: 'resting_hr', label: 'FC au repos', unit: 'bpm', r: 50, color: 'var(--series-3)' },
] as const

// One measure's ring: its track, its arc and two ticks, where its normal and its limit fall
function MeasureArc({
  measure,
  r,
  color,
}: {
  readonly measure: Measure
  readonly r: number
  readonly color: string
}) {
  const length = 2 * Math.PI * r
  const fraction = measureFraction(measure)
  return (
    <g>
      <circle cx={90} cy={90} r={r} fill="none" stroke="var(--grid)" strokeWidth={8} />
      {fraction > 0 ? (
        <circle
          cx={90}
          cy={90}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={8}
          strokeDasharray={`${fraction * length} ${length}`}
          transform="rotate(-90 90 90)"
        />
      ) : null}
      {[measure.limit, measure.normal]
        .map((at) => measureFraction({ ...measure, value: at }))
        .map((tick) => (
          <line
            key={tick}
            x1={90}
            y1={90 - r - 5}
            x2={90}
            y2={90 - r - 10}
            stroke="var(--ink-2)"
            strokeWidth={2}
            transform={`rotate(${tick * 360} 90 90)`}
          />
        ))}
    </g>
  )
}

// The verdict as rings: the light's color around, each measured value's arc inside (a missing one
// draws no ring; the legend beside it carries the words and the values)
function Gauge(props: Pick<Judged, 'light' | 'hrv' | 'resting_hr'>) {
  return (
    <svg
      className={`gauge status ${LIGHTS[props.light].status}`}
      viewBox="-8 -8 196 196"
      aria-hidden="true"
    >
      <circle
        className="ring"
        cx={90}
        cy={90}
        r={84}
        fill="none"
        stroke="currentColor"
        strokeWidth={6}
      />
      {MEASURES.map((m) => {
        const measure = props[m.key]
        return measure === null ? null : (
          <MeasureArc key={m.key} measure={measure} r={m.r} color={m.color} />
        )
      })}
    </svg>
  )
}

function VerdictCard({ verdict }: { verdict: Verdict }) {
  if (verdict.kind === 'no-night') {
    return (
      <div className="card">
        <span className="status wait">Nuit pas encore synchronisée</span>
        <p className="note">Pas encore de nuit aujourd'hui : synchronise ta montre.</p>
      </div>
    )
  }
  if (verdict.kind === 'too-few') {
    return (
      <div className="card">
        <span className="status wait">Pas assez de données</span>
        <p className="note">
          Il faut 7 nuits sur les 28 derniers jours pour connaître ta normale : HRV{' '}
          {verdict.nights.hrv}, FC au repos {verdict.nights.resting_hr}.
        </p>
      </div>
    )
  }
  const light = LIGHTS[verdict.light]
  return (
    <div className="card">
      <div className="row verdict">
        <Gauge light={verdict.light} hrv={verdict.hrv} resting_hr={verdict.resting_hr} />
        <div className="verdict-text">
          <span className={`status ${light.status}`}>{light.label}</span>
          <p className="note">{light.advice}</p>
          {verdict.reasons.length > 0 ? (
            <ul>
              {verdict.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
          <p className="legend">
            {MEASURES.map((m) => {
              const measure = verdict[m.key]
              return (
                <span key={m.key}>
                  <i style={{ background: m.color }} />
                  {measure === null
                    ? `${m.label} –`
                    : `${m.label} ${fmt(measure.value)} ${m.unit} (normale ${fmt(measure.normal)}, seuil ${fmt(shownLimit(measure), 1)})`}
                </span>
              )
            })}
            <span>récupération {fmt(verdict.recovery_h)} h</span>
          </p>
        </div>
      </div>
    </div>
  )
}

// Today's strength session as the Renfo page has it: its exercises by name, the pain rule's count,
// and the player started at the gym or at home
function StrengthLine({ strength }: { strength: NonNullable<Morning['strength']> }) {
  const session = strength.session
  return (
    <>
      <p className="note">{strength.exercises.join(' · ')}</p>
      {strength.flags > 0 ? (
        <p className="renfo-warn">
          Règle des 3/10 : {strength.flags} exercice{strength.flags > 1 ? 's' : ''} à régresser
        </p>
      ) : null}
      {session === null ? null : (
        <>
          {strength.place === null ? null : (
            <p className="note place">
              <strong>{PLACE_LABEL[strength.place.best]}</strong> · {strength.place.why}
            </p>
          )}
          <div className="row starts">
            {(strength.place?.best === 'home'
              ? (['maison', 'gym'] as const)
              : (['gym', 'maison'] as const)
            ).map((variant, index) => (
              <Link
                key={variant}
                className={
                  index > 0 && strength.place !== null && strength.place.best !== 'either'
                    ? 'cta quiet'
                    : 'cta'
                }
                to="/renfo/seance"
                search={{ source: 'program', id: session, variant }}
              >
                {variant === 'gym' ? '▶ À la salle' : '▶ À la maison'}
              </Link>
            ))}
          </div>
        </>
      )}
      <Link to="/renfo">Les charges et les régressions →</Link>
    </>
  )
}

function PlanCard({
  planned,
  strength,
}: {
  planned: Morning['planned']
  strength: Morning['strength']
}) {
  const proposed = strength?.from === 'proposal' ? strength : null
  return (
    <div className="card">
      <h2>Au programme</h2>
      {planned.length === 0 && proposed === null ? (
        <p className="note">Rien de prévu aujourd'hui : repos, ou une sortie libre.</p>
      ) : null}
      {proposed === null ? null : (
        <div className="home-plan">
          <p className="home-plan-title">
            Renfo proposé : {proposed.title}
            <span className="note"> · pas encore sur la montre</span>
          </p>
          <StrengthLine strength={proposed} />
        </div>
      )}
      {planned.map((workout) =>
        workout.sport === 'strength_training' && strength?.from === 'calendar' ? (
          <div key={workout.id} className="home-plan">
            <p className="home-plan-title">
              Renfo : {workout.name}
              {workout.minutes === null ? '' : ` · ${fmt(workout.minutes)} min`}
            </p>
            <StrengthLine strength={strength} />
          </div>
        ) : (
          <div key={workout.id} className="home-plan">
            <p className="home-plan-title">
              {workout.name}
              {workout.minutes === null ? '' : ` · ${fmt(workout.minutes)} min`}
              {workout.kcal === null ? '' : ` · ~${fmt(workout.kcal)} kcal`}
            </p>
            {workout.steps ? (
              <details>
                <summary>Les étapes</summary>
                <ul>
                  {workout.steps.split('\n').map((step, index) => (
                    // A fixed list: its lines may repeat (interval, recovery, interval…)
                    <li key={index}>{step}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        )
      )}
    </div>
  )
}

const burnLine = (burn: Burn): string => {
  switch (burn.kind) {
    case 'known':
      return `~${fmt(burn.total)} kcal dépensées (repos ${fmt(burn.rest)} + séances ${fmt(burn.sessions)})`
    case 'session-unknown':
      return `~${fmt(burn.rest)} kcal au repos, plus la séance`
    case 'no-rest':
      return 'Dépense : pas encore de jour de repos mesuré'
  }
}

// The day's energy in one paragraph
function EnergyLine({ burn, protein_g, weighed }: Pick<Morning, 'burn' | 'protein_g' | 'weighed'>) {
  return (
    <div className="card">
      <h2>Énergie</h2>
      <p>
        {burnLine(burn)} ·{' '}
        {protein_g === null ? 'plan nutrition illisible' : `${fmt(protein_g)} g de protéines`} ·
        pesée {weighed ? 'faite' : 'pas encore faite'}
      </p>
      <Link to="/nutrition">La cible du jour et la tendance du poids →</Link>
    </div>
  )
}

function JournalCard({ notes }: { notes: Morning['notes'] }) {
  return (
    <section className="card">
      <h2>Journal, 14 jours</h2>
      <ul>
        {notes.map((note) => (
          <li key={note.time}>
            <strong>{dayLabel(note.day)}</strong>
            {note.where === null ? null : (
              <>
                {' · '}
                <Link to="/body">{note.where}</Link>
              </>
            )}{' '}
            : {note.text}
          </li>
        ))}
      </ul>
    </section>
  )
}

// The days from one date to another (both YYYY-MM-DD)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

type Race = Extract<ListedRace, { _tag: 'Race' }>

// The target races to come, the nearest first: how far, the course, the predicted time
function RacesAhead({ races, today }: { races: ReadonlyArray<ListedRace>; today: string }) {
  const ahead = races.filter((race): race is Race => race._tag === 'Race' && race.date >= today)
  if (ahead.length === 0) return null
  return (
    <section>
      <h2>Objectifs</h2>
      <p className="sub">
        <Link to="/races">toutes les courses →</Link>
      </p>
      <ol className="races-ahead">
        {ahead.map((race) => {
          const days = daysBetween(today, race.date)
          return (
            <li key={race.slug} className="card">
              <Link className="race-ahead" to="/races/$slug" params={{ slug: race.slug }}>
                <span className="race-ahead-count">
                  {days === 0 ? "aujourd'hui" : `J−${fmt(days)}`}
                </span>
                <span className="race-ahead-name">{race.name}</span>
                <span className="race-ahead-facts">
                  {longDay(race.date)} · {fmt(race.km, 1)} km
                  {race.d_plus >= 100 ? ` · ${fmt(race.d_plus)} m D+` : ''}
                </span>
                <span className="race-ahead-facts">
                  {race.predicted_s === null
                    ? 'pas encore de prédiction'
                    : `prédit ${hours(race.predicted_s)}`}
                  {race.planned ? ' · plan prêt' : ''}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const WEEK_SERIES = [
  { key: 'run', label: 'Course', color: 'var(--series-1)', value: (w: Week) => w.run_h },
  { key: 'bike', label: 'Vélo', color: 'var(--series-2)', value: (w: Week) => w.bike_h },
  { key: 'other', label: 'Autre', color: 'var(--series-3)', value: (w: Week) => w.other_h },
]

// The Garmin connection: a word in the header when all is well, a card when it needs a hand
function GarminLine({
  garmin,
}: {
  garmin: Awaited<ReturnType<typeof api.web.dashboard>>['garmin']
}) {
  const last = garmin.runs.find((run) => run.finished_at !== null)
  const lastOk = garmin.runs.find((run) => run.ok === true)
  const synced = garmin.syncing
    ? 'synchro en cours…'
    : `dernière synchro ${when(lastOk?.finished_at ?? null)}`
  if (!garmin.session.logged_in || last?.logged_out === true || last?.ok === false) {
    return (
      <div className="card row home-garmin">
        <span className="status bad">
          {garmin.session.logged_in
            ? last?.logged_out === true
              ? 'Session Garmin refusée'
              : 'Dernière synchro en échec'
            : 'Garmin non connecté'}
        </span>
        <span className="note">{synced}</span>
        <Link to="/garmin">Reconnecter →</Link>
      </div>
    )
  }
  return <span className="status good">Garmin connecté · {synced}</span>
}

function Dashboard() {
  const { dashboard: d, garmin, caffeine, races } = Route.useLoaderData()
  const l7: Period = d.last7
  const p7: Period = d.previous7
  const empty = d.totals.activities === 0 && d.totals.days === 0
  const healthy =
    garmin.session.logged_in && garmin.runs.find((run) => run.finished_at !== null)?.ok !== false

  return (
    <main className="home">
      <h1>{longDay(d.today)}</h1>
      <p className="sub home-sub">
        {healthy ? <GarminLine garmin={garmin} /> : 'Ta journée, ta forme, tes objectifs.'}
      </p>
      {healthy ? null : <GarminLine garmin={garmin} />}

      {empty ? (
        <section className="card">
          <h2>Aucune donnée pour l'instant</h2>
          <p className="note">
            Connecte ton compte Garmin sur la page <Link to="/garmin">Connexion Garmin</Link> : la
            première synchro récupère les 14 derniers jours. Pour tout l'historique, importe
            l'export Garmin (« Exporter vos données ») avec <code>pnpm backfill export.zip</code>.
          </p>
        </section>
      ) : null}

      <section className="home-lead">
        <div className="home-morning">
          <h2>Ce matin</h2>
          <p className="sub">
            {d.night ? `nuit du ${longDay(d.night.day)}` : 'Pas encore de nuit enregistrée'} ·{' '}
            <Link to="/sleep">tout le sommeil →</Link>
          </p>
          <VerdictCard verdict={d.morning.verdict} />
          <div className="figures">
            <Tile label="Sommeil" value={hours(d.night?.sleep_s)}>
              <div className="delta">score {fmt(d.night?.sleep_score)}</div>
            </Tile>
            <Tile label="HRV" value={fmt(d.night?.hrv)} unit="ms">
              <div className="delta">{d.night?.hrv_status?.toLowerCase() ?? '–'}</div>
            </Tile>
            <Tile label="FC au repos" value={fmt(d.night?.resting_hr)} unit="bpm">
              <div className="delta">body battery {fmt(d.night?.body_battery_wake)}</div>
            </Tile>
            <Tile label="Readiness" value={fmt(d.night?.readiness)} unit="/ 100">
              <div className="delta">VO2max {fmt(d.night?.vo2max)}</div>
            </Tile>
          </div>
        </div>
        <div className="home-day">
          <h2>Aujourd'hui</h2>
          <p className="sub">ce qui est prévu, ce qu'il faut manger</p>
          <PlanCard planned={d.morning.planned} strength={d.morning.strength} />
          <EnergyLine
            burn={d.morning.burn}
            protein_g={d.morning.protein_g}
            weighed={d.morning.weighed}
          />
          <CafeCard today={caffeine} compact />
        </div>
      </section>

      <RacesAhead races={races} today={d.today} />

      {d.morning.notes.length > 0 ? <JournalCard notes={d.morning.notes} /> : null}

      <section>
        <h2>7 derniers jours</h2>
        <p className="sub">
          Du{' '}
          {numericDay(
            new Date(Date.parse(`${d.today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10)
          )}{' '}
          à aujourd'hui, face aux 7 jours d'avant
        </p>
        <div className="figures">
          <Tile label="Activités" value={fmt(l7.activities)}>
            <Delta now={l7.activities} before={p7.activities} unit="" />
          </Tile>
          <Tile label="Distance" value={fmt(l7.distance_km, 1)} unit="km">
            <Delta now={l7.distance_km} before={p7.distance_km} unit="km" />
          </Tile>
          <Tile label="En mouvement" value={fmt(l7.moving_h, 1)} unit="h">
            <Delta now={l7.moving_h} before={p7.moving_h} unit="h" />
          </Tile>
          <Tile label="Charge" value={fmt(l7.training_load)}>
            <Delta now={l7.training_load} before={p7.training_load} unit="" />
          </Tile>
        </div>
        <div className="card home-volume">
          <h2>Volume par semaine</h2>
          <p className="sub">Heures en mouvement, 12 dernières semaines</p>
          <StackedColumns
            rows={d.weeks}
            series={WEEK_SERIES}
            x={(w) => w.week}
            unit="h"
            title="Heures en mouvement par semaine et par sport"
          />
        </div>
      </section>

      <section>
        <h2>Récupération, 28 jours</h2>
        <p className="sub">Une mesure par graphique</p>
        <div className="grid cols-3">
          <div className="card">
            <h2>HRV (ms)</h2>
            <LineChart
              points={d.nights.map((n) => ({
                key: n.day,
                label: dayLabel(n.day),
                tick: shortDay(n.day),
                value: n.hrv,
              }))}
              color="var(--series-1)"
              format={(v) => fmt(v)}
              title="HRV"
            />
          </div>
          <div className="card">
            <h2>FC au repos (bpm)</h2>
            <LineChart
              points={d.nights.map((n) => ({
                key: n.day,
                label: dayLabel(n.day),
                tick: shortDay(n.day),
                value: n.resting_hr,
              }))}
              color="var(--series-1)"
              format={(v) => fmt(v)}
              title="FC au repos"
            />
          </div>
          <div className="card">
            <h2>Sommeil (h)</h2>
            <LineChart
              points={d.nights.map((n) => ({
                key: n.day,
                label: dayLabel(n.day),
                tick: shortDay(n.day),
                value: n.sleep_s === null ? null : n.sleep_s / 3600,
              }))}
              color="var(--series-1)"
              format={(v) => fmt(v, 1)}
              title="Sommeil"
            />
          </div>
        </div>
      </section>

      <section>
        <h2>Dernières activités</h2>
        <p className="sub">
          <Link to="/activities">toutes les activités →</Link>
        </p>
        <ol className="recent">
          {d.recent.map((a) => (
            <li key={a.id}>
              <Link className="recent-row" to="/activities/$id" params={{ id: String(a.id) }}>
                <span className="recent-day">{dayLabel(a.day)}</span>
                <span className="recent-name">
                  {a.name ?? sport(a.sport)}
                  <small>{sport(a.sport)}</small>
                </span>
                <span className="recent-facts">
                  <span>{fmt(a.distance_km, 1)} km</span>
                  <span>{a.moving_min === null ? '–' : hours(a.moving_min * 60)}</span>
                  <span>{pace(a.pace_s)} /km</span>
                  <span>{fmt(a.avg_hr)} bpm</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <p className="note home-totals">
        {fmt(d.totals.activities)} activités et {fmt(d.totals.days)} jours en base
        {d.totals.first_day ? ` depuis le ${numericDay(d.totals.first_day)}` : ''} ·{' '}
        {fmt(d.totals.distance_km)} km au total
      </p>
    </main>
  )
}
