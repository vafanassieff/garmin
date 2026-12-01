import { Link } from '@tanstack/react-router'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

import { api } from '#src/api/client.ts'
import { CLIPS, clipUrl, type Demo, searchUrl } from '#src/strength/demos.ts'
import { PLACE_LABEL } from '#src/strength/dose.ts'
import {
  EFFORT_LABEL,
  EFFORTS,
  type Effort,
  EQUIPMENT_LABEL,
  kgLabel,
  nextSetKg,
  setsSummary,
} from '#src/strength/loads.ts'
import type { LoggedSet } from '#src/strength/log.ts'
import type { MoveId } from '#src/strength/moves.ts'
import type { Step } from '#src/strength/steps.ts'
import type { RunExercise, SessionRun } from '#src/strength/strength.ts'

import { duration, fmt } from './format.ts'
// The 3D mannequin and three.js, in their own chunk
const Move3D = lazy(() => import('./move-3d.tsx'))

function MoveFigure({
  id,
  label,
  still = false,
}: {
  readonly id: MoveId
  readonly label: string
  readonly still?: boolean
}) {
  return (
    <Suspense fallback={<span className="move3d move3d-wait" />}>
      <Move3D id={id} label={label} still={still} />
    </Suspense>
  )
}

// The session player: a session step by step as a coach app runs it. Each set shows its target
// and the load to put on; the reps, the load and how it felt are typed in one tap each; the rest
// counts down, the next step under it; timed holds and drills count down too, three beeps before
// the end. The load moves set by set with how the last one went (loads.ts's nextSetKg). The run
// survives a reload (this browser's storage) and keeps the screen on; at the end the session goes
// to the logbook (data/strength/log/).

type Phase = 'overview' | 'work' | 'rest' | 'done'

interface Entry {
  readonly reps: number | null
  readonly kg: number | null
  readonly seconds: number | null
  readonly effort: Effort | null
}

interface Run {
  readonly key: string
  readonly started: string | null
  readonly index: number
  readonly phase: Phase
  // A timed step's clock: when it started, and its seconds already counted before a pause
  readonly clockFrom: number | null
  readonly restEnds: number | null
  readonly entries: Readonly<Record<string, Entry>>
  // The working load of each exercise, moved set by set
  readonly kg: Readonly<Record<string, number | null>>
  readonly note: string
}

const STORE = 'garmin.renfo.player'
const SOUND = 'garmin.renfo.sound'

const read = (key: string) => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null) => {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Not kept: the run goes on in this page
  }
}

const fresh = (key: string, session: SessionRun): Run => ({
  key,
  started: null,
  index: 0,
  phase: 'overview',
  clockFrom: null,
  restEnds: null,
  entries: {},
  kg: Object.fromEntries(
    Object.values(session.exercises).map((exercise) => [exercise.id, exercise.advice.kg])
  ),
  note: '',
})

// The run this browser kept for this session, else a new one
const restored = (key: string, session: SessionRun): Run => {
  const text = read(STORE)
  if (text === null) return fresh(key, session)
  try {
    const run = JSON.parse(text) as Run
    return run.key === key && run.index < session.steps.length ? run : fresh(key, session)
  } catch {
    return fresh(key, session)
  }
}

// --- Sound and the screen

const audio = { context: null as AudioContext | null }
const beep = (frequency: number, ms: number) => {
  const context = audio.context
  if (context === null) return
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  oscillator.frequency.value = frequency
  gain.gain.setValueAtTime(0.12, context.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + ms / 1000)
  oscillator.connect(gain).connect(context.destination)
  oscillator.start()
  oscillator.stop(context.currentTime + ms / 1000)
}
const buzz = (pattern: number | Array<number>) => {
  try {
    navigator.vibrate(pattern)
  } catch {
    // No vibration here
  }
}

// The screen kept on while the run goes on (when the browser lets it)
const useWakeLock = (on: boolean) => {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let gone = false
    const take = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock
        .request('screen')
        .then(async (taken) => {
          if (gone) return taken.release()
          lock = taken
          return undefined
        })
        .catch(() => undefined)
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release()
    }
  }, [on])
}

// A clock that ticks four times a second while `on`
const useNow = (on: boolean) => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [on])
  return now
}

// --- Words

const SIDE = { left: 'côté gauche', right: 'côté droit' } as const
const BLOCK = { warmup: 'Échauffement', main: 'Séance', cooldown: 'Étirements' } as const

const setLabel = (step: Step) =>
  step.block === 'main'
    ? [
        step.round === null
          ? `Série ${step.set} sur ${step.sets}`
          : `Tour ${step.round} sur ${step.sets}`,
        step.side === null ? null : SIDE[step.side],
      ]
        .filter((part) => part !== null)
        .join(' · ')
    : BLOCK[step.block]

const targetLabel = (step: Step, exercise: RunExercise | undefined) => {
  const reps = exercise?.advice.reps ?? step.reps
  const seconds = exercise?.advice.seconds ?? step.seconds
  return [
    reps === null ? `${seconds ?? 0} s` : `${reps} répétitions`,
    step.tempo === null ? null : `tempo ${step.tempo}`,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

// "3 × 10 par côté · tempo 3-0-3"
const doseText = (step: Step, exercise: RunExercise) => {
  const reps = exercise.advice.reps ?? step.reps
  const seconds = exercise.advice.seconds ?? step.seconds
  return [
    `${step.sets} × ${reps ?? `${seconds ?? 0} s`}${step.side === null ? '' : ' par côté'}`,
    step.tempo === null ? null : `tempo ${step.tempo}`,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

const loadLabel = (exercise: RunExercise, kg: number | null) =>
  kg === null
    ? EQUIPMENT_LABEL[exercise.advice.equipment]
    : `${kgLabel(kg)}${exercise.advice.per_hand ? ' par main' : ''} · ${EQUIPMENT_LABEL[exercise.advice.equipment]}`

// --- Inputs

function Stepper({
  label,
  value,
  step,
  unit,
  onChange,
}: {
  readonly label: string
  readonly value: number | null
  readonly step: number
  readonly unit: string
  readonly onChange: (value: number | null) => void
}) {
  const shown = value === null ? '' : String(value).replace('.', ',')
  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <div className="stepper-row">
        <button
          type="button"
          className="secondary"
          aria-label={`${label} : moins ${fmt(step, 2)}`}
          onClick={() => onChange(Math.max(0, Math.round(((value ?? 0) - step) * 100) / 100))}
        >
          −
        </button>
        <input
          inputMode="decimal"
          aria-label={label}
          value={shown}
          onChange={(event) => {
            const text = event.target.value.replace(',', '.').trim()
            const parsed = Number(text)
            onChange(text === '' || !Number.isFinite(parsed) ? null : Math.max(0, parsed))
          }}
        />
        <span className="stepper-unit">{unit}</span>
        <button
          type="button"
          className="secondary"
          aria-label={`${label} : plus ${fmt(step, 2)}`}
          onClick={() => onChange(Math.round(((value ?? 0) + step) * 100) / 100)}
        >
          +
        </button>
      </div>
    </div>
  )
}

function Efforts({
  value,
  onChange,
}: {
  readonly value: Effort | null
  readonly onChange: (effort: Effort | null) => void
}) {
  return (
    <div className="effort" role="group" aria-label="Ressenti de la série">
      {EFFORTS.map((effort) => (
        <button
          key={effort}
          type="button"
          className="secondary"
          aria-pressed={value === effort}
          onClick={() => onChange(value === effort ? null : effort)}
        >
          {EFFORT_LABEL[effort]}
        </button>
      ))}
    </div>
  )
}

// A machine's settings, written where the user stands at it
function MachineNote({ exercise }: { readonly exercise: RunExercise }) {
  const [note, setNote] = useState(exercise.machine?.note ?? '')
  const [step, setStep] = useState<number | null>(exercise.machine?.step_kg ?? null)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const weighted = exercise.advice.step_kg !== null
  const save = () => {
    setState('saving')
    api.web
      .strengthMachine({ exercise: exercise.id, note: note === '' ? null : note, step_kg: step })
      .then(() => setState('saved'))
      .catch(() => setState('failed'))
  }
  return (
    <details className="machine">
      <summary>
        {exercise.machine?.note === null || exercise.machine === null
          ? 'Réglages de la machine'
          : `Réglages : ${exercise.machine.note}`}
      </summary>
      <label>
        Ce que tu règles (siège, dossier, goupille…)
        <input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
      </label>
      {weighted ? (
        <Stepper
          label="Pas de charge de cette machine"
          value={step ?? exercise.advice.step_kg}
          step={0.5}
          unit="kg"
          onChange={setStep}
        />
      ) : null}
      <div className="row">
        <button type="button" className="secondary" onClick={save} disabled={state === 'saving'}>
          Enregistrer les réglages
        </button>
        <span className="note" role="status">
          {state === 'saved'
            ? 'Enregistré.'
            : state === 'failed'
              ? 'Pas enregistré, réessaie.'
              : ''}
        </span>
      </div>
    </details>
  )
}

// --- How it is done

const ANGLE = 'garmin.renfo.angle.'

const useReducedMotion = () => {
  const subscribe = useCallback((onChange: () => void) => {
    const list = matchMedia('(prefers-reduced-motion: reduce)')
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])
  return useSyncExternalStore(
    subscribe,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false
  )
}

// Garmin's animation of the movement, looping without sound, its five angles under it (the one
// chosen remembered per exercise in this browser); else a link to a video search, opened apart
export function DemoView({
  demo,
  name,
  compact = false,
  lazy = false,
}: {
  readonly demo: Demo | null
  readonly name: string
  readonly compact?: boolean
  // A list of many: still until tapped (a video is 5 MB)
  readonly lazy?: boolean
}) {
  const key = demo?.key ?? null
  const [clip, setClip] = useState(0)
  const [missing, setMissing] = useState<ReadonlySet<number>>(new Set())
  const [started, setStarted] = useState(!lazy)
  const reduced = useReducedMotion()
  useEffect(() => {
    if (key === null) return
    const stored = Number(read(`${ANGLE}${key}`))
    setClip(Number.isInteger(stored) && stored > 0 && stored < CLIPS ? stored : 0)
    setMissing(new Set())
  }, [key])
  if (demo === null) return null
  if (!started && (key !== null || demo.move !== null)) {
    return (
      <figure className="demo">
        <button
          type="button"
          className="demo-start"
          onClick={() => setStarted(true)}
          aria-label={`Voir l’animation : ${name}`}
        >
          {key === null ? (
            demo.move === null ? null : (
              <MoveFigure id={demo.move} label={name} still />
            )
          ) : (
            <img src={clipUrl(key, 0, 'jpg')} alt="" loading="lazy" />
          )}
          <span className="demo-play">▶</span>
        </button>
      </figure>
    )
  }
  if (key === null && demo.move !== null) {
    return (
      <figure className={compact ? 'demo compact' : 'demo'}>
        <MoveFigure id={demo.move} label={name} />
        {demo.note === null || compact ? null : (
          <figcaption className="note">{demo.note}</figcaption>
        )}
      </figure>
    )
  }
  if (key === null) {
    return demo.search === '' || compact ? null : (
      <p className="note demo-search">
        <a href={searchUrl(demo.search)} target="_blank" rel="noopener noreferrer">
          Voir une démonstration en vidéo ↗
        </a>{' '}
        <span className="muted">(une recherche YouTube, dans un autre onglet)</span>
      </p>
    )
  }
  const choose = (next: number) => {
    setClip(next)
    write(`${ANGLE}${key}`, next === 0 ? null : String(next))
  }
  return (
    <figure className={compact ? 'demo compact' : 'demo'}>
      <video
        key={`${key}-${clip}`}
        src={clipUrl(key, clip, 'mp4')}
        poster={clipUrl(key, clip, 'jpg')}
        autoPlay={!reduced}
        controls={reduced}
        muted
        loop
        playsInline
        preload={compact ? 'none' : 'metadata'}
        aria-label={`Démonstration : ${name}`}
      />
      {compact ? null : (
        <div className="demo-angles" role="group" aria-label="Angle de vue">
          {Array.from({ length: CLIPS }, (_, index) =>
            missing.has(index) ? null : (
              <button
                key={index}
                type="button"
                aria-pressed={index === clip}
                aria-label={`Vue ${index + 1}`}
                onClick={() => choose(index)}
              >
                <img
                  src={clipUrl(key, index, 'jpg')}
                  alt=""
                  loading="lazy"
                  onError={() => setMissing((known) => new Set([...known, index]))}
                />
              </button>
            )
          )}
        </div>
      )}
      {demo.note === null || compact ? null : <figcaption className="note">{demo.note}</figcaption>}
    </figure>
  )
}

// --- The player

export function SessionPlayer({ session }: { readonly session: SessionRun }) {
  const key = `${session.source}/${session.session}/${session.variant ?? ''}`
  const steps = session.steps
  // The server's render and the first in the browser: the overview; the kept run once mounted
  const [run, setRun] = useState<Run>(() => fresh(key, session))
  const [mounted, setMounted] = useState(false)
  const [sound, setSound] = useState(true)
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setRun(restored(key, session))
    setSound(read(SOUND) !== 'off')
    setMounted(true)
  }, [key])
  useEffect(() => {
    if (mounted) write(STORE, run.phase === 'overview' ? null : JSON.stringify(run))
  }, [run, mounted])

  const step = steps[run.index]
  const exercise = step === undefined ? undefined : session.exercises[step.exercise]
  const timed = step !== undefined && step.reps === null
  const now = useNow(run.phase === 'work' || run.phase === 'rest')
  useWakeLock(run.phase === 'work' || run.phase === 'rest')

  // What the current step's inputs hold: its entry once typed, else the target and the load
  const entry: Entry =
    step === undefined
      ? { reps: null, kg: null, seconds: null, effort: null }
      : (run.entries[step.key] ?? {
          reps: exercise?.advice.reps ?? step.reps,
          kg: step.logged ? (run.kg[step.exercise] ?? null) : null,
          seconds: exercise?.advice.seconds ?? step.seconds,
          effort: null,
        })
  const target = exercise?.advice.seconds ?? step?.seconds ?? 0
  const elapsed = run.clockFrom === null ? 0 : Math.max(0, (now - run.clockFrom) / 1000)
  const left =
    run.phase === 'rest' && run.restEnds !== null
      ? Math.max(0, Math.ceil((run.restEnds - now) / 1000))
      : Math.max(0, Math.ceil(target - elapsed))

  const sounded = useRef<string>('')
  const ping = (what: string, frequency: number, ms: number) => {
    if (sounded.current === what) return
    sounded.current = what
    if (sound) beep(frequency, ms)
  }

  // The step done: its entry kept, the load moved, then the rest or the next step
  const finish = (done: Entry) => {
    if (step === undefined) return
    setRun((current) => {
      const entries = step.logged ? { ...current.entries, [step.key]: done } : current.entries
      const lastSide = step.side !== 'left'
      const kg =
        step.logged && lastSide && exercise !== undefined && done.kg !== null
          ? {
              ...current.kg,
              [step.exercise]: nextSetKg(
                done.kg,
                done,
                exercise.advice.reps ?? step.reps,
                exercise.advice.step_kg
              ),
            }
          : step.logged && step.side === 'left' && done.kg !== null
            ? { ...current.kg, [step.exercise]: done.kg }
            : current.kg
      const next = current.index + 1
      if (next >= steps.length) {
        return { ...current, entries, kg, phase: 'done', clockFrom: null, restEnds: null }
      }
      if (step.rest_s <= 0) {
        return {
          ...current,
          entries,
          kg,
          index: next,
          phase: 'work',
          clockFrom: null,
          restEnds: null,
        }
      }
      return {
        ...current,
        entries,
        kg,
        phase: 'rest',
        clockFrom: null,
        restEnds: Date.now() + step.rest_s * 1000,
      }
    })
  }

  // The rest over: the next step, its clock started at once when it is a drill
  const advance = () =>
    setRun((current) => {
      const next = current.index + 1
      if (next >= steps.length) return { ...current, phase: 'done', restEnds: null }
      const coming = steps[next]
      return {
        ...current,
        index: next,
        phase: 'work',
        restEnds: null,
        clockFrom: coming !== undefined && !coming.logged ? Date.now() : null,
      }
    })

  // The clocks' ends and their beeps
  useEffect(() => {
    if (run.phase === 'rest' && run.restEnds !== null) {
      const remaining = Math.ceil((run.restEnds - now) / 1000)
      if (remaining <= 3 && remaining > 0) ping(`rest-${run.index}-${remaining}`, 660, 120)
      if (remaining <= 0) {
        ping(`rest-${run.index}-end`, 990, 400)
        buzz([200, 100, 200])
        advance()
      }
    }
    if (run.phase === 'work' && run.clockFrom !== null && timed) {
      const remaining = Math.ceil(target - (now - run.clockFrom) / 1000)
      if (remaining <= 3 && remaining > 0) ping(`work-${run.index}-${remaining}`, 660, 120)
      if (remaining <= 0) {
        ping(`work-${run.index}-end`, 990, 400)
        buzz(300)
        finish({ ...entry, seconds: Math.round(target) })
      }
    }
  }, [now])

  const begin = () => {
    try {
      audio.context ??= new AudioContext()
      void audio.context.resume()
    } catch {
      // No sound here
    }
    setRun((current) => ({
      ...current,
      started: current.started ?? new Date().toISOString(),
      phase: 'work',
      clockFrom: steps[current.index]?.logged === false ? Date.now() : null,
    }))
  }

  const edit = (patch: Partial<Entry>) => {
    if (step === undefined) return
    setRun((current) => ({
      ...current,
      entries: { ...current.entries, [step.key]: { ...entry, ...patch } },
      ...(patch.kg === undefined ? {} : { kg: { ...current.kg, [step.exercise]: patch.kg } }),
    }))
  }

  const back = () =>
    setRun((current) => ({
      ...current,
      index: Math.max(0, current.index - 1),
      phase: 'work',
      clockFrom: null,
      restEnds: null,
    }))

  const skip = () =>
    setRun((current) => {
      const next = current.index + 1
      return next >= steps.length
        ? { ...current, phase: 'done', clockFrom: null, restEnds: null }
        : { ...current, index: next, phase: 'work', clockFrom: null, restEnds: null }
    })

  const restart = () => {
    if (
      run.started !== null &&
      saving !== 'saved' &&
      !window.confirm('Effacer cette séance et recommencer ?')
    ) {
      return
    }
    write(STORE, null)
    setRun(fresh(key, session))
    setSaving('idle')
  }

  const logged = useMemo(
    (): Array<LoggedSet> =>
      steps.flatMap((each) => {
        const done = run.entries[each.key]
        const of = session.exercises[each.exercise]
        if (!each.logged || done === undefined || of === undefined) return []
        return [
          {
            exercise: each.exercise,
            name: each.name,
            set: each.round ?? each.set,
            side: each.side,
            reps: each.reps === null ? null : done.reps,
            weight_kg: of.advice.step_kg === null ? null : done.kg,
            seconds: each.reps === null ? done.seconds : null,
            effort: done.effort,
            target_reps: of.advice.reps ?? each.reps,
            target_seconds: of.advice.seconds ?? each.seconds,
            target_kg: of.advice.kg,
            equipment: of.advice.equipment,
          },
        ]
      }),
    [run.entries, steps, session.exercises]
  )

  const save = () => {
    if (run.started === null || logged.length === 0) return
    setSaving('saving')
    setError(null)
    api.web
      .strengthSave({
        time: run.started,
        finished: new Date().toISOString(),
        source: session.source,
        session: session.session,
        title: session.title,
        variant: session.variant,
        sets: logged,
        ...(run.note.trim() === '' ? {} : { note: run.note.trim().slice(0, 500) }),
      })
      .then(() => {
        write(STORE, null)
        setSaving('saved')
        return undefined
      })
      .catch((failure: unknown) => {
        setSaving('failed')
        setError(failure instanceof Error ? failure.message : 'La séance n’a pas été enregistrée.')
      })
  }

  const toggleSound = () => {
    setSound((on) => {
      write(SOUND, on ? 'off' : null)
      return !on
    })
  }

  const progress = steps.length === 0 ? 0 : Math.round((run.index / steps.length) * 100)
  const startedMs = run.started === null ? null : Date.parse(run.started)

  if (run.phase === 'overview' || step === undefined) {
    return <Overview session={session} onStart={begin} />
  }

  if (run.phase === 'done') {
    const volume = logged.reduce((sum, set) => sum + (set.weight_kg ?? 0) * (set.reps ?? 0), 0)
    const byExercise: Array<{ name: string; sets: Array<LoggedSet> }> = []
    for (const set of logged) {
      const current = byExercise.at(-1)
      if (current?.sets[0]?.exercise === set.exercise) current.sets.push(set)
      else byExercise.push({ name: set.name, sets: [set] })
    }
    return (
      <div className="player">
        <p className="player-block">Terminé</p>
        <h1>{session.title}</h1>
        <div className="grid cols-3 player-totals">
          <div className="tile">
            <div className="label">Durée</div>
            <div className="value">
              {startedMs === null ? '–' : duration((Date.now() - startedMs) / 1000)}
            </div>
          </div>
          <div className="tile">
            <div className="label">Séries notées</div>
            <div className="value">{fmt(logged.length)}</div>
          </div>
          {volume > 0 ? (
            <div className="tile">
              <div className="label">Volume</div>
              <div className="value">
                {fmt(volume)}
                <small>kg</small>
              </div>
            </div>
          ) : null}
        </div>
        {byExercise.length === 0 ? null : (
          <ul className="player-plan">
            {byExercise.map((exercise, index) => (
              // A fixed list: an exercise may come back in a circuit
              <li key={index}>
                <strong>{exercise.name}</strong>
                <br />
                {setsSummary(
                  exercise.sets,
                  exercise.sets.some((set) => set.side !== null)
                )}
              </li>
            ))}
          </ul>
        )}
        <label>
          Une note (comment c’était, une gêne…)
          <textarea
            value={run.note}
            maxLength={500}
            rows={3}
            onChange={(event) => setRun((current) => ({ ...current, note: event.target.value }))}
          />
        </label>
        {saving === 'saved' ? (
          <>
            <p className="status good" role="status">
              Séance enregistrée dans le carnet.
            </p>
            <Link to="/renfo" className="cta">
              Retour au renfo
            </Link>
          </>
        ) : (
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={save}
              disabled={saving === 'saving' || logged.length === 0}
            >
              Enregistrer la séance
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                setRun((current) => ({
                  ...current,
                  phase: 'work',
                  clockFrom: null,
                  restEnds: null,
                }))
              }
            >
              Revenir à la séance
            </button>
            <button type="button" className="secondary" onClick={restart}>
              Abandonner
            </button>
          </div>
        )}
        {logged.length === 0 ? (
          <p className="note">Aucune série notée : rien à enregistrer.</p>
        ) : null}
        {error === null ? null : <p className="error">{error}</p>}
      </div>
    )
  }

  const next = steps[run.index + 1]
  const nextExercise = next === undefined ? undefined : session.exercises[next.exercise]

  return (
    <div className="player">
      <div className="player-bar">
        <div className="player-progress" aria-hidden="true">
          <i style={{ width: `${progress}%` }} />
        </div>
        <span className="note">
          {run.index + 1} / {steps.length}
          {startedMs === null ? '' : ` · ${duration((now - startedMs) / 1000)}`}
        </span>
        <span className="player-tools">
          <button type="button" className="link" onClick={toggleSound} aria-pressed={sound}>
            {sound ? 'Son activé' : 'Son coupé'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => setRun((current) => ({ ...current, phase: 'done', restEnds: null }))}
          >
            Finir la séance
          </button>
        </span>
      </div>

      {run.phase === 'rest' ? (
        <div className="player-rest">
          <p className="player-block">Repos</p>
          <p className="player-clock" aria-live="off">
            {duration(left)}
          </p>
          <div className="row">
            <button
              type="button"
              className="secondary"
              onClick={() =>
                setRun((current) => ({
                  ...current,
                  restEnds: (current.restEnds ?? Date.now()) + 15_000,
                }))
              }
            >
              +15 s
            </button>
            <button type="button" className="primary" onClick={advance}>
              Passer le repos
            </button>
          </div>
          {next === undefined ? null : (
            <div className="card player-next">
              <h2>À suivre</h2>
              <DemoView demo={nextExercise?.demo ?? next.demo} name={next.name} compact />
              <p>
                <strong>{next.name}</strong>
                <br />
                {setLabel(next)} · {targetLabel(next, nextExercise)}
                {next.logged && nextExercise !== undefined && nextExercise.advice.step_kg !== null
                  ? ` · ${loadLabel(nextExercise, run.kg[next.exercise] ?? null)}`
                  : ''}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="player-work">
          <DemoView demo={exercise?.demo ?? step.demo} name={step.name} />
          <p className="player-block">{setLabel(step)}</p>
          <h1 className="player-name">{step.name}</h1>
          <p className="player-target">{targetLabel(step, exercise)}</p>
          {exercise?.flag === null || exercise?.flag === undefined ? null : (
            <p className="renfo-warn">
              Règle des 3/10 ({exercise.flag.structures.map((s) => `${s.pain}/10`).join(', ')}) :{' '}
              {exercise.flag.regression}
            </p>
          )}
          <p className="note">{step.cue}</p>

          {timed ? (
            <div className="player-timer">
              <p className="player-clock">{duration(run.clockFrom === null ? target : left)}</p>
              {run.clockFrom === null ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => setRun((current) => ({ ...current, clockFrom: Date.now() }))}
                >
                  ▶ Démarrer {fmt(target)} s
                </button>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => finish({ ...entry, seconds: Math.round(elapsed) })}
                >
                  Terminer maintenant
                </button>
              )}
            </div>
          ) : null}

          {step.logged && exercise !== undefined ? (
            <div className="player-inputs">
              {exercise.advice.step_kg === null ? null : (
                <>
                  <Stepper
                    label={`Charge${exercise.advice.per_hand ? ' par main' : ''} (${EQUIPMENT_LABEL[exercise.advice.equipment]})`}
                    value={entry.kg}
                    step={exercise.advice.step_kg}
                    unit="kg"
                    onChange={(kg) => edit({ kg })}
                  />
                  {step.set === 1 && step.side !== 'right' ? (
                    <p className="note">{exercise.advice.why}</p>
                  ) : null}
                </>
              )}
              {step.reps === null ? null : (
                <Stepper
                  label="Répétitions faites"
                  value={entry.reps}
                  step={1}
                  unit="reps"
                  onChange={(reps) => edit({ reps: reps === null ? null : Math.round(reps) })}
                />
              )}
              <Efforts value={entry.effort} onChange={(effort) => edit({ effort })} />
              {exercise.advice.last === null ? null : (
                <p className="note muted">Dernière fois : {exercise.advice.last.summary}</p>
              )}
              {exercise.advice.step_kg === null ||
              exercise.advice.equipment !== 'machine' ? null : (
                <MachineNote exercise={exercise} />
              )}
            </div>
          ) : null}

          <div className="row player-actions">
            {timed ? null : (
              <button type="button" className="primary" onClick={() => finish(entry)}>
                {step.logged ? 'Série faite' : 'Fait'}
              </button>
            )}
            <button type="button" className="secondary" onClick={skip}>
              Passer
            </button>
            {run.index > 0 ? (
              <button type="button" className="secondary" onClick={back}>
                ◀ Précédent
              </button>
            ) : null}
          </div>
          {exercise === undefined ? null : (
            <details className="player-more">
              <summary>Plus facile, plus dur, muscles</summary>
              <p className="note">
                <strong>Plus facile :</strong> {exercise.regression}
              </p>
              {exercise.harder === null ? null : (
                <p className="note">
                  <strong>Plus dur :</strong> {exercise.harder}
                </p>
              )}
              <p className="note">
                <strong>Muscles :</strong> {exercise.muscles}
              </p>
            </details>
          )}
        </div>
      )}
      <p className="note muted">
        <button type="button" className="link" onClick={restart}>
          Recommencer la séance
        </button>
      </p>
    </div>
  )
}

function Overview({
  session,
  onStart,
}: {
  readonly session: SessionRun
  readonly onStart: () => void
}) {
  const exercises = Object.values(session.exercises)
  const drills = session.steps.filter((step) => !step.logged).length
  return (
    <div className="player">
      <p className="player-block">{session.subtitle}</p>
      <h1>{session.title}</h1>
      <p className="sub">
        Environ {fmt(session.minutes)} min · {exercises.length} exercice
        {exercises.length > 1 ? 's' : ''}
        {drills > 0 ? ` · échauffement et étirements guidés` : ''}
      </p>
      {session.place === null ? null : (
        <p className="note place">
          <strong>{PLACE_LABEL[session.place.best]}</strong> · {session.place.why}
          {session.variant === null ? null : (
            <>
              {' '}
              <Link
                to="/renfo/seance"
                search={{
                  source: 'program',
                  id: session.session,
                  variant: session.variant === 'gym' ? 'maison' : 'gym',
                }}
              >
                {session.variant === 'gym' ? 'Version maison →' : 'Version salle →'}
              </Link>
            </>
          )}
        </p>
      )}
      {session.note === null ? null : <p className="note">{session.note}</p>}
      <button type="button" className="primary player-start" onClick={onStart}>
        ▶ Commencer
      </button>
      {exercises.length === 0 ? null : (
        <ol className="player-plan">
          {exercises.map((exercise) => {
            const first = session.steps.find((step) => step.logged && step.exercise === exercise.id)
            return (
              <li
                key={exercise.id}
                className={
                  exercise.demo.key === null && exercise.demo.move === null
                    ? undefined
                    : 'with-still'
                }
              >
                {exercise.demo.key === null ? (
                  exercise.demo.move === null ? null : (
                    <div className="still">
                      <MoveFigure id={exercise.demo.move} label={exercise.name} still />
                    </div>
                  )
                ) : (
                  <img
                    className="still"
                    src={clipUrl(exercise.demo.key, 0, 'jpg')}
                    alt=""
                    loading="lazy"
                  />
                )}
                <div>
                  <strong>{exercise.name}</strong>
                  {exercise.flag === null ? null : (
                    <span className="renfo-warn"> · règle des 3/10</span>
                  )}
                  <br />
                  {first === undefined ? null : doseText(first, exercise)}
                  {exercise.advice.step_kg === null ? null : (
                    <>
                      {' · '}
                      <strong>
                        {exercise.advice.kg === null
                          ? `à tester (${EQUIPMENT_LABEL[exercise.advice.equipment]})`
                          : loadLabel(exercise, exercise.advice.kg)}
                      </strong>
                      <br />
                      <span className="note muted">{exercise.advice.why}</span>
                    </>
                  )}
                  <br />
                  <span className="note muted">{exercise.muscles}</span>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
