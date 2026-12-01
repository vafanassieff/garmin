// What to put on the bar, the dumbbells or the machine, without I/O: the equipment an exercise uses
// (the programme's, else its load cue's words, else its Garmin key's), the steps its load moves by,
// and the next load from the sessions logged. No imports: the session player runs it too.
//
// The rule is double progression, the usual way to load a strength block (e.g. Helms, Morgan &
// Valdez, The Muscle and Strength Pyramid: Training, 2019): keep the load until every set reaches
// the prescribed reps, then add one step; a set two reps short or more takes one step off. When the
// prescription's reps change (a new phase), the load is carried by Epley's estimated 1RM, the reps
// in reserve of the cue (RPE 8: 2) counted as reps. A first time starts from the cue's own kg, else
// from a share of the body weight, else from a test set.

export const EQUIPMENT = [
  'barbell',
  'dumbbell',
  'kettlebell',
  'machine',
  'cable',
  'backpack',
  'ankle_weight',
  'band',
  'bodyweight',
] as const
export type Equipment = (typeof EQUIPMENT)[number]

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  barbell: 'barre',
  dumbbell: 'haltères',
  kettlebell: 'kettlebell',
  machine: 'machine',
  cable: 'poulie',
  backpack: 'sac à dos',
  ankle_weight: 'lest de cheville',
  band: 'élastique',
  bodyweight: 'poids du corps',
}

// The steps a load moves by: two 1.25 kg plates on a bar, a rack's 2 kg dumbbells, a stack's 5 kg;
// none without a load to read
export const STEP_KG: Record<Equipment, number | null> = {
  barbell: 2.5,
  dumbbell: 2,
  kettlebell: 4,
  machine: 5,
  cable: 2.5,
  backpack: 1,
  ankle_weight: 0.5,
  band: null,
  bodyweight: null,
}

// The kg typed for dumbbells is each hand's
export const perHand = (equipment: Equipment) => equipment === 'dumbbell'

// The load cue's words, each with the equipment it names
const CUE_WORDS: ReadonlyArray<readonly [RegExp, Equipment]> = [
  [/halt[eè]re/iu, 'dumbbell'],
  [/\bbarre\b/iu, 'barbell'],
  [/kettlebell/iu, 'kettlebell'],
  [/machine|presse/iu, 'machine'],
  [/poulie/iu, 'cable'],
  [/sac [àa] dos/iu, 'backpack'],
  [/lests? de cheville/iu, 'ankle_weight'],
  [/[ée]lastique/iu, 'band'],
  [/poids du corps/iu, 'bodyweight'],
]

// The words of Garmin's catalog keys that name the equipment
const KEY_WORDS: ReadonlyArray<readonly [RegExp, Equipment]> = [
  [/DUMBBELL/u, 'dumbbell'],
  [/BARBELL/u, 'barbell'],
  [/KETTLEBELL/u, 'kettlebell'],
  [/CABLE/u, 'cable'],
  [/WEIGHTED_SEATED|MACHINE|LEG_PRESS|SMITH/u, 'machine'],
]

// The equipment named first in a text, null when none is
const firstNamed = (text: string, words: ReadonlyArray<readonly [RegExp, Equipment]>) => {
  let best: { readonly at: number; readonly equipment: Equipment } | null = null
  for (const [pattern, equipment] of words) {
    const at = text.search(pattern)
    if (at !== -1 && (best === null || at < best.at)) best = { at, equipment }
  }
  return best?.equipment ?? null
}

// The programme's own when it says, else the cue's first word for one ("Poulie ou élastique
// moyen": the cable), else the Garmin key's, else the body weight
export const equipmentOf = (exercise: {
  readonly equipment?: Equipment | null | undefined
  readonly load: string
  readonly garmin: { readonly exercise_name: string } | null
}): Equipment =>
  exercise.equipment ??
  firstNamed(exercise.load, CUE_WORDS) ??
  (exercise.garmin === null ? null : firstNamed(exercise.garmin.exercise_name, KEY_WORDS)) ??
  'bodyweight'

const number = (text: string) => Number(text.replace(',', '.'))

// The kg a cue starts from: the low end of "8–12 kg", each hand's in "2×6–8 kg", "12 kg"
export const cueKg = (load: string): number | null => {
  const match = /(?:\d+\s*[×x]\s*)?(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?\s*kg/u.exec(load)
  return match?.[1] === undefined ? null : number(match[1])
}

// The reps in reserve a cue asks: "RPE 8" leaves 2, "3 répétitions en réserve" 3; 2 when it says
// nothing
export const reserveOf = (load: string): number => {
  const reserve = /(\d+)\s*(?:répétitions?\s*)?en réserve/u.exec(load)
  if (reserve?.[1] !== undefined) return Number(reserve[1])
  const rpe = /RPE\s*(\d+(?:[.,]\d)?)/u.exec(load)
  if (rpe?.[1] !== undefined) return Math.max(0, Math.round(10 - number(rpe[1])))
  return 2
}

// How a set felt: 3 reps or more left (easy), 1-2 (right), none or failed (hard)
export const EFFORTS = ['easy', 'right', 'hard'] as const
export type Effort = (typeof EFFORTS)[number]
export const EFFORT_LABEL: Record<Effort, string> = {
  easy: 'Facile',
  right: 'Juste',
  hard: 'Dur',
}

export interface DoneSet {
  readonly reps: number | null
  readonly weight_kg: number | null
  readonly seconds: number | null
  readonly effort: Effort | null
}

// One session of an exercise: its day and its sets in order
export interface DoneExercise {
  readonly day: string
  readonly sets: ReadonlyArray<DoneSet>
}

export type LoadBasis = 'up' | 'hold' | 'down' | 'convert' | 'cue' | 'start' | 'test' | 'bodyweight'

export interface LoadAdvice {
  readonly equipment: Equipment
  readonly per_hand: boolean
  readonly step_kg: number | null
  // The load to put on, null when there is none to read (the body weight, a band) or to guess
  readonly kg: number | null
  // The reps or seconds to aim for: the prescription's, or more when it was easy
  readonly reps: number | null
  readonly seconds: number | null
  readonly basis: LoadBasis
  // Why, in French
  readonly why: string
  readonly last: { readonly day: string; readonly summary: string } | null
}

// "22,5 kg", "8 kg"
export const kgLabel = (kg: number) =>
  `${(Math.round(kg * 100) / 100).toString().replace('.', ',')} kg`

const roundTo = (kg: number, step: number) => Math.round(Math.round(kg / step) * step * 100) / 100
const floorTo = (kg: number, step: number) =>
  Math.round(Math.floor(kg / step + 1e-9) * step * 100) / 100

const epley = (kg: number, reps: number) => kg * (1 + reps / 30)

// A session's sets in words: "3 × 10 à 20 kg", "10, 8 à 22,5 kg", "3 × 30 s"; per side, a pair of
// sets counted once
export const setsSummary = (sets: ReadonlyArray<DoneSet>, perSide: boolean): string => {
  const groups: Array<{ what: string; count: number }> = []
  for (const set of sets) {
    const what =
      set.reps === null
        ? `${set.seconds ?? 0} s`
        : `${set.reps}${set.weight_kg !== null && set.weight_kg > 0 ? ` à ${kgLabel(set.weight_kg)}` : ''}`
    const current = groups.at(-1)
    if (current?.what === what) current.count += 1
    else groups.push({ what, count: 1 })
  }
  const halve = perSide && groups.every((group) => group.count % 2 === 0)
  const text = groups
    .map(({ what, count }) => {
      const n = halve ? count / 2 : count
      return n === 1 ? what : `${n} × ${what}`
    })
    .join(', ')
  return halve ? `${text} par côté` : text
}

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
}

export interface LoadInput {
  // The prescription: reps or seconds, its load cue
  readonly reps: number | null
  readonly seconds: number | null
  readonly load: string
  readonly per_side: boolean
  readonly equipment: Equipment
  // The user's own step for this machine, else the equipment's
  readonly step_kg: number | null
  // The sessions of this exercise, newest first
  readonly history: ReadonlyArray<DoneExercise>
  // The first load as a share of the body weight (each hand's for dumbbells), and that weight
  readonly start_bw: number | null
  readonly body_kg: number | null
  // The pain rule flags the exercise: no step up
  readonly painful: boolean
}

// Without a load to read: more reps or seconds once every set reached them and felt easy
const bodyweightAdvice = (input: LoadInput, base: Omit<LoadAdvice, 'basis' | 'why'>) => {
  const [last] = input.history
  if (last === undefined || last.sets.length === 0) {
    return { ...base, basis: 'bodyweight' as const, why: input.load }
  }
  const easy = last.sets.every((set) => set.effort === 'easy')
  if (input.reps !== null) {
    const hit = last.sets.every((set) => (set.reps ?? 0) >= (input.reps ?? 0))
    if (hit && easy && !input.painful) {
      return {
        ...base,
        reps: input.reps + 2,
        basis: 'up' as const,
        why: `Facile la dernière fois : vise ${input.reps + 2} répétitions, ou passe à la version plus dure.`,
      }
    }
    return {
      ...base,
      basis: 'hold' as const,
      why: hit ? `${input.reps} répétitions, comme la dernière fois.` : input.load,
    }
  }
  const target = input.seconds ?? 0
  const held = last.sets.every((set) => (set.seconds ?? 0) >= target)
  if (held && easy && !input.painful) {
    return {
      ...base,
      seconds: target + 10,
      basis: 'up' as const,
      why: `Facile la dernière fois : tiens ${target + 10} s.`,
    }
  }
  return { ...base, basis: 'hold' as const, why: input.load }
}

// The next load: see the module's comment
export const adviseLoad = (input: LoadInput): LoadAdvice => {
  const step = input.step_kg
  const last = input.history.find((session) => session.sets.some((set) => (set.weight_kg ?? 0) > 0))
  const base = {
    equipment: input.equipment,
    per_hand: perHand(input.equipment),
    step_kg: step,
    kg: null,
    reps: input.reps,
    seconds: input.seconds,
    last:
      input.history[0] === undefined
        ? null
        : {
            day: input.history[0].day,
            summary: setsSummary(input.history[0].sets, input.per_side),
          },
  }
  if (step === null) return bodyweightAdvice(input, base)
  const reserve = reserveOf(input.load)
  const target = input.reps

  if (last === undefined) {
    const fromCue = cueKg(input.load)
    if (fromCue !== null) {
      return {
        ...base,
        kg: fromCue,
        basis: 'cue',
        why: `La charge du programme pour commencer : ${kgLabel(fromCue)}. Ajuste dès la première série.`,
      }
    }
    if (input.start_bw !== null && input.body_kg !== null) {
      const kg = Math.max(step, floorTo(input.start_bw * input.body_kg, step))
      return {
        ...base,
        kg,
        basis: 'start',
        why: `Première fois : environ ${Math.round(input.start_bw * 100)} % de ton poids (${kgLabel(input.body_kg)}), pour garder ${reserve} répétitions en réserve. Ajuste dès la première série.`,
      }
    }
    return {
      ...base,
      basis: 'test',
      why:
        target === null
          ? 'Première fois : une charge que tu tiens sans trembler jusqu’au bout.'
          : `Première fois : une charge que tu soulèverais ${target + reserve} fois, pour en faire ${target}. La suite se calcule ensuite.`,
    }
  }

  const loaded = last.sets.filter((set) => (set.weight_kg ?? 0) > 0)
  const top = Math.max(...loaded.map((set) => set.weight_kg ?? 0))
  const atTop = loaded.filter((set) => set.weight_kg === top)
  if (target === null) {
    return { ...base, kg: top, basis: 'hold', why: `Garde ${kgLabel(top)}.` }
  }
  const usual = median(atTop.map((set) => set.reps ?? 0))
  if (Math.abs(usual - target) >= 3) {
    const best = Math.max(
      ...loaded.map((set) =>
        set.reps === null || set.reps < 1 || set.reps > 12 ? 0 : epley(set.weight_kg ?? 0, set.reps)
      )
    )
    if (best > 0) {
      const kg = Math.max(step, floorTo(best / (1 + (target + reserve) / 30), step))
      return {
        ...base,
        kg,
        basis: 'convert',
        why: `Nouvelle dose (${target} répétitions) : ${kgLabel(kg)}, d’après ton 1RM estimé de ${kgLabel(Math.round(best * 10) / 10)}.`,
      }
    }
  }
  const hit = atTop.every((set) => (set.reps ?? 0) >= target)
  const hard = atTop.some((set) => set.effort === 'hard')
  const short = atTop.some((set) => (set.reps ?? 0) <= target - 2)
  if (hit && !hard) {
    if (input.painful) {
      return {
        ...base,
        kg: top,
        basis: 'hold',
        why: `Toutes tes séries à ${target} avec ${kgLabel(top)}, mais la hausse attend que la douleur redescende.`,
      }
    }
    const kg = roundTo(top + step, step)
    return {
      ...base,
      kg,
      basis: 'up',
      why: `Toutes tes séries à ${target} avec ${kgLabel(top)} la dernière fois : passe à ${kgLabel(kg)}.`,
    }
  }
  if (short) {
    const kg = Math.max(step, roundTo(top - step, step))
    return {
      ...base,
      kg,
      basis: 'down',
      why: `Séries incomplètes à ${kgLabel(top)} la dernière fois : redescends à ${kgLabel(kg)} et reconstruis.`,
    }
  }
  return {
    ...base,
    kg: top,
    basis: 'hold',
    why: `Garde ${kgLabel(top)} jusqu’à ${target} répétitions à chaque série.`,
  }
}

// The next set's load during a session: a step up after an easy set at the reps, a step down
// after a hard one short of them or one two reps short, else the same
export const nextSetKg = (
  kg: number,
  done: Pick<DoneSet, 'reps' | 'effort'>,
  target: number | null,
  step: number | null
): number => {
  if (step === null || target === null) return kg
  const reps = done.reps ?? 0
  if (done.effort === 'easy' && reps >= target) return roundTo(kg + step, step)
  if ((done.effort === 'hard' && reps < target) || reps <= target - 2) {
    return Math.max(step, roundTo(kg - step, step))
  }
  return kg
}
