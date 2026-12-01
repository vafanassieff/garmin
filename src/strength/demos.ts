import { ANIMATED } from './animated.ts'
import type { MoveId } from './moves.ts'

// How an exercise is shown done, without I/O (the player runs it too): Garmin's animation when it
// is exactly the exercise, else this app's own line drawing of it (moves.ts); a link to look for
// a video only for a new exercise of the coach's that neither has, opened only when tapped. The animations are fetched by this server from
// Garmin's public catalog and served from here (see demo-media.ts): the browser asks nobody else.

export type AnimatedKey = (typeof ANIMATED)[number]
const ANIMATED_KEYS: ReadonlySet<string> = new Set(ANIMATED)
export const isAnimated = (key: string): key is AnimatedKey => ANIMATED_KEYS.has(key)

export interface Demo {
  // Garmin's animated exercise, null when none is close enough
  readonly key: AnimatedKey | null
  // Else the app's own drawing of it
  readonly move: MoveId | null
  // What the animation does differently, in French
  readonly note: string | null
  // A video search for the movement, when there is no animation
  readonly search: string
}

// An animation's clips as this app serves them: the first is the side view when there is one
export const CLIPS = 5
export const clipUrl = (key: AnimatedKey, clip: number, kind: 'mp4' | 'jpg') =>
  `/demo/${key}/${clip}.${kind}`

// The search a tap opens, in a new tab
export const searchUrl = (search: string) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(search)}`

export const shown = (key: AnimatedKey, note: string | null = null): Demo => ({
  key,
  move: null,
  note,
  search: '',
})
export const drawn = (move: MoveId, note: string | null = null): Demo => ({
  key: null,
  move,
  note,
  search: '',
})

// By the exercise's id in the logbook: the programme's (its home variant's with _maison) and the
// home sessions'. Garmin's animation only when it is the exercise itself (one leg when it is one
// leg, the knee bent when it is, the same support); else the app's drawing of it.
export const DEMOS: Readonly<Record<string, Demo>> = {
  split_squat: drawn('bulgarian_bench'),
  split_squat_maison: drawn('bulgarian_chair'),
  chair_split_squat: drawn('bulgarian_chair'),
  step_down: drawn('step_down'),
  step_down_maison: drawn('single_leg_sit'),
  romanian_deadlift: drawn('romanian_deadlift'),
  romanian_deadlift_maison: drawn('single_leg_rdl'),
  chair_single_leg_rdl: drawn('single_leg_rdl'),
  calf_raise_straight: drawn('calf_step'),
  calf_raise_straight_maison: drawn('calf_single'),
  single_leg_calf_raise: drawn('calf_single'),
  calf_raise_bent: drawn('calf_seated'),
  calf_raise_bent_maison: drawn('calf_bent'),
  bent_knee_calf_raise: drawn('calf_bent'),
  dead_bug: drawn('dead_bug'),
  side_plank_abduction: drawn('side_plank_abduction', 'Vu de face.'),
  side_plank_abduction_maison: drawn('side_plank_abduction', 'Vu de face.'),
  copenhagen_plank: drawn(
    'copenhagen',
    'Vu de face : la jambe du dessus sur le banc ou la chaise.'
  ),
  copenhagen_plank_maison: drawn(
    'copenhagen',
    'Vu de face : la jambe du dessus sur le banc ou la chaise.'
  ),
  single_leg_bridge: shown('HIP_RAISE/SINGLE_LEG_HIP_RAISE'),
  single_leg_bridge_maison: drawn('bridge_chair'),
  chair_single_leg_bridge: drawn('bridge_chair'),
  nordic_curl: drawn('nordic_curl'),
  nordic_curl_maison: drawn('hamstring_bridge'),
  pallof_press: drawn(
    'pallof_press',
    'La poulie est sur ton côté : presse droit devant, le buste ne tourne pas vers elle.'
  ),
  pallof_press_maison: drawn('shoulder_taps'),
  plank_shoulder_tap: drawn('shoulder_taps'),
  pogo_hops: drawn('pogo_hops'),
  chair_step_up: drawn('chair_step_up'),
  wall_sit: drawn('wall_sit'),
  forearm_plank: drawn('forearm_plank'),
  side_plank: drawn('side_plank', 'Vu de face.'),
  prone_back_extension: drawn('superman'),
  clamshell: shown('HIP_RAISE/CLAMS'),
  chair_squat: drawn('chair_squat'),
  incline_push_up: drawn('incline_push_up'),
  reverse_lunge: drawn('reverse_lunge'),
  chair_dips: drawn('chair_dips'),
  incline_mountain_climber: drawn('incline_mountain_climber'),
  glute_bridge: shown('HIP_RAISE/HIP_RAISE'),
  pike_push_up: drawn('pike_push_up'),
  prone_ytw: drawn('prone_ytw', 'Vu de dessus : les bras dessinent un Y, un T, puis un W.'),
  hollow_hold: drawn('hollow_hold'),
}

// The warm-ups' and stretches' drills, by their name (home.ts, steps.ts); the bike's five minutes
// need none
export const DRILL_DEMOS: Readonly<Record<string, Demo>> = {
  'Squats au poids du corps': shown('SQUAT/SQUAT'),
  'Fentes avant alternées': shown('LUNGE/LUNGE'),
  'Montées sur pointes': drawn('calf_double'),
  'Marche sur place, genoux hauts': drawn('march'),
  'Balancier de jambe avant-arrière': drawn('leg_swings'),
  'Squats lents': shown('SQUAT/SQUAT'),
  'Étirement des quadriceps debout': drawn('quad_stretch'),
  'Ischios, talon sur la chaise': shown('WARM_UP/STANDING_HAMSTRING_STRETCH'),
  'Mollets contre le mur': drawn('calf_wall'),
  'Cercles de bassin': shown('WARM_UP/HIP_CIRCLES'),
  'Fentes latérales lentes': drawn('side_lunge', 'Vu de face.'),
  'Bird dog': shown('CORE/ARM_AND_LEG_EXTENSION_ON_KNEES'),
  'Pigeon au sol': shown('POSE/ONE_LEGGED_PIGEON'),
  'Fente du psoas, genou au sol': drawn('psoas_kneeling'),
  'Papillon assis': shown('POSE/BOUND_ANGLE'),
  'Jumping jacks': shown('CARDIO/JUMPING_JACKS'),
  'Respiration, allongé': shown('MOVE/BELLY_BREATHING'),
  'Chaîne arrière, debout': shown('POSE/STANDING_FORWARD_BEND'),
  'Cercles de bras': shown('LATERAL_RAISE/ARM_CIRCLES'),
  'Pompes contre le mur': drawn('wall_push_up'),
  'Ouvertures de poitrine': shown('WARM_UP/CHEST_OPENERS'),
  'Posture de l’enfant': shown('POSE/CHILDS'),
  'Cercles de cheville': drawn('ankle_circles'),
  'Genou au mur (cheville)': drawn('knee_to_wall'),
  'Enfilage d’aiguille, à quatre pattes': shown('POSE/THREAD_THE_NEEDLE'),
  'Squat profond, mains jointes': shown('POSE/SQUAT_PALM_PRESS'),
}

export const drillDemo = (name: string): Demo | null =>
  Object.hasOwn(DRILL_DEMOS, name) ? (DRILL_DEMOS[name] ?? null) : null

// An exercise's demonstration: the table's, else its own Garmin key when Garmin animates it, else a
// search for its name
export const demoOf = (
  id: string,
  name: string,
  garmin: { readonly category: string; readonly exercise_name: string } | null
): Demo => {
  if (Object.hasOwn(DEMOS, id)) {
    const known = DEMOS[id]
    if (known !== undefined) return known
  }
  const key = garmin === null ? null : `${garmin.category}/${garmin.exercise_name}`
  return key !== null && isAnimated(key)
    ? shown(key)
    : { key: null, move: null, note: null, search: `${name} exercice` }
}
