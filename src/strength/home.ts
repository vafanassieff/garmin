import { both, type StructureId } from './program.ts'

// Complete sessions to do at home with nothing but a chair, without I/O: a warm-up, the work and a
// cool-down, for a runner (legs, hips and trunk first; a little upper body), in the same terms as
// the programme's exercises so the pain rule, the body map and the logbook read them alike. Fixed
// here rather than in data/: they are the app's, not the coach's (the programme's home variants
// are, for the parents' house with a backpack).
//
// Chosen for the knee of autumn 2026 too: slow eccentric step-downs and split squats, and a wall
// sit, an isometric hold that eases patellar tendon pain at once (Rio et al. 2015, Br J Sports Med
// 49(19):1277-1283: 5 × 45 s); the pain rule regresses them like the programme's.

// A timed drill of the warm-up or the cool-down: done, not logged
export interface Drill {
  readonly name: string
  readonly cue: string
  readonly seconds: number
  readonly per_side: boolean
}

export interface HomeExercise {
  // Unique across the app's exercises: the same movement keeps its id (and its logbook) everywhere
  readonly id: string
  readonly name: string
  readonly cue: string
  readonly sets: number
  readonly reps: number | null
  readonly seconds: number | null
  readonly per_side: boolean
  readonly tempo: string | null
  readonly rest_s: number
  // On the anatomy model (lower body and trunk); empty for the arms and chest it does not have
  readonly primary: ReadonlyArray<StructureId>
  readonly secondary: ReadonlyArray<StructureId>
  // The muscles in words, the arms and chest included
  readonly muscles: string
  readonly regression: string
  // What to do once it is easy
  readonly harder: string
}

export interface HomeSession {
  readonly id: string
  readonly name: string
  readonly focus: string
  // sets: every set of an exercise, then the next; circuit: one set of each, `rounds` times
  readonly format: 'sets' | 'circuit'
  readonly rounds: number
  // Between two rounds of a circuit
  readonly round_rest_s: number
  readonly warmup: ReadonlyArray<Drill>
  readonly exercises: ReadonlyArray<HomeExercise>
  readonly cooldown: ReadonlyArray<Drill>
}

const QUADS = both('vastus_medialis', 'vastus_lateralis', 'vastus_intermedius', 'rectus_femoris')
const HAMSTRINGS = both(
  'long_head_of_biceps_femoris',
  'short_head_of_biceps_femoris',
  'semitendinosus',
  'semimembranosus'
)
const GASTROCNEMIUS = both('medial_head_of_gastrocnemius', 'lateral_head_of_gastrocnemius')
const OBLIQUES = both('external_abdominal_oblique', 'internal_abdominal_oblique')
const ADDUCTORS = both('adductor_longus', 'adductor_brevis', 'adductor_magnus', 'gracilis')
const CORE = both('rectus_abdominis', 'transversus_abdominis')
const ERECTORS = both('iliocostalis_lumborum', 'longissimus_thoracis', 'multifidus_lumborum')
const HIP_FLEXORS = both('iliacus', 'psoas_major')

const drill = (name: string, seconds: number, cue: string, per_side = false): Drill => ({
  name,
  cue,
  seconds,
  per_side,
})

const CHAIR = 'Une chaise solide, sans roulettes, dossier contre un mur : elle ne doit pas glisser.'

// --- The exercises, by movement

const splitSquat: HomeExercise = {
  id: 'chair_split_squat',
  name: 'Fente bulgare, pied arrière sur la chaise',
  cue: 'Le dessus du pied arrière sur l’assise, le genou avant dans l’axe du pied, descente 3 s, remontée 3 s, le buste un peu penché.',
  sets: 3,
  reps: 8,
  seconds: null,
  per_side: true,
  tempo: '3-0-3',
  rest_s: 45,
  primary: [...QUADS, ...both('gluteus_maximus')],
  secondary: both('adductor_magnus', 'gluteus_medius', 'quadriceps_tendon', 'patellar_ligament'),
  muscles: 'quadriceps, fessiers, adducteurs',
  regression: 'Fente statique, les deux pieds au sol, amplitude réduite (genou à 60°).',
  harder: 'Tempo 4-1-3, puis un sac à dos lesté.',
}

const stepUp: HomeExercise = {
  id: 'chair_step_up',
  name: 'Montée sur la chaise, descente lente',
  cue: 'Tout le pied sur l’assise, pousse avec la jambe du haut sans t’élancer de l’autre, redescends en 3 s, genou au-dessus du 2e orteil.',
  sets: 2,
  reps: 8,
  seconds: null,
  per_side: true,
  tempo: '1-0-3',
  rest_s: 45,
  primary: [
    ...both('vastus_medialis', 'vastus_lateralis', 'rectus_femoris'),
    ...both('gluteus_maximus'),
  ],
  secondary: both('gluteus_medius', 'patellar_ligament', 'quadriceps_tendon'),
  muscles: 'quadriceps, fessiers',
  regression: 'Une marche d’escalier au lieu de la chaise.',
  harder: 'Descente en 5 s, puis un sac à dos lesté.',
}

const wallSit: HomeExercise = {
  id: 'wall_sit',
  name: 'Chaise contre le mur (isométrique)',
  cue: 'Dos au mur, cuisses entre 60° et l’horizontale, le poids dans les talons ; respire, ne bloque pas.',
  sets: 4,
  reps: null,
  seconds: 45,
  per_side: false,
  tempo: null,
  rest_s: 45,
  primary: QUADS,
  secondary: both('patellar_ligament', 'quadriceps_tendon', 'gluteus_maximus'),
  muscles: 'quadriceps, tendon rotulien',
  regression: 'Moins bas (genou à 45°), 5 × 30 s.',
  harder: 'Plus bas, puis sur une jambe, l’autre tendue devant, 4 × 20 s par jambe.',
}

const singleLegRdl: HomeExercise = {
  id: 'chair_single_leg_rdl',
  name: 'Soulevé de terre roumain sur une jambe',
  cue: 'Une main sur le dossier pour l’équilibre, la jambe libre part en arrière, dos plat, bassin face au sol, stop quand l’arrière de la cuisse tire.',
  sets: 3,
  reps: 8,
  seconds: null,
  per_side: true,
  tempo: '3-0-1',
  rest_s: 30,
  primary: [...HAMSTRINGS, ...both('gluteus_maximus')],
  secondary: both('gluteus_medius', 'adductor_magnus', 'multifidus_lumborum'),
  muscles: 'ischios, fessiers',
  regression: 'Sur deux jambes, les mains glissent le long des cuisses.',
  harder: 'Sans la chaise, puis un sac à dos dans la main opposée.',
}

const chairBridge: HomeExercise = {
  id: 'chair_single_leg_bridge',
  name: 'Pont fessier sur une jambe, talon sur la chaise',
  cue: 'Allongé, un talon sur l’assise, l’autre jambe en l’air : le bassin monte sans tourner, 1 s serré en haut.',
  sets: 3,
  reps: 12,
  seconds: null,
  per_side: true,
  tempo: '1-1-2',
  rest_s: 30,
  primary: [...both('gluteus_maximus'), ...HAMSTRINGS],
  secondary: both('gluteus_medius'),
  muscles: 'fessiers, ischios',
  regression: 'Les deux talons sur la chaise.',
  harder: 'Pause de 3 s en haut.',
}

const calfRaise: HomeExercise = {
  id: 'single_leg_calf_raise',
  name: 'Mollets sur une jambe',
  cue: 'Une main sur le dossier, monte le plus haut possible, 1 s en haut, redescends en 2 s ; un livre sous l’avant-pied donne plus d’amplitude.',
  sets: 3,
  reps: 12,
  seconds: null,
  per_side: true,
  tempo: '1-1-2',
  rest_s: 30,
  primary: [...GASTROCNEMIUS, ...both('calcaneal_tendon')],
  secondary: both('soleus', 'fibularis_longus', 'tibialis_posterior'),
  muscles: 'mollets, tendon d’Achille',
  regression: 'Sur deux pieds, 3 × 20.',
  harder: 'Tempo 3-1-3, puis un sac à dos.',
}

const soleusRaise: HomeExercise = {
  id: 'bent_knee_calf_raise',
  name: 'Mollets genou fléchi (soléaire)',
  cue: 'Genou fléchi à 30–40° tout du long, une main sur le dossier, monte sur la pointe et redescends lentement.',
  sets: 2,
  reps: 12,
  seconds: null,
  per_side: true,
  tempo: '1-1-2',
  rest_s: 30,
  primary: [...both('soleus'), ...both('calcaneal_tendon')],
  secondary: [...GASTROCNEMIUS, ...both('tibialis_posterior', 'flexor_hallucis_longus')],
  muscles: 'soléaire, tendon d’Achille',
  regression: 'Sur deux pieds.',
  harder: 'Assis au bord de la chaise, un sac à dos lourd sur les genoux, 3 × 20.',
}

const sidePlankAbduction: HomeExercise = {
  id: 'side_plank_abduction',
  name: 'Gainage latéral avec abduction',
  cue: 'Sur le coude, le corps aligné, la jambe du dessus monte tendue, le pied parallèle au sol.',
  sets: 2,
  reps: 10,
  seconds: null,
  per_side: true,
  tempo: '2-1-2',
  rest_s: 30,
  primary: both('gluteus_medius', 'gluteus_minimus', 'tensor_fasciae_latae'),
  secondary: [...OBLIQUES, ...both('quadratus_lumborum')],
  muscles: 'moyen fessier, obliques',
  regression: 'Abduction couché sur le côté, sans gainage.',
  harder: 'Pause de 2 s en haut.',
}

const copenhagen: HomeExercise = {
  id: 'copenhagen_plank',
  name: 'Copenhagen plank, genou sur la chaise',
  cue: 'Gainage latéral sur le coude, l’intérieur du genou du dessus posé sur l’assise, la jambe du dessous libre ; le corps reste aligné.',
  sets: 3,
  reps: null,
  seconds: 20,
  per_side: true,
  tempo: null,
  rest_s: 45,
  primary: ADDUCTORS,
  secondary: [...OBLIQUES, ...both('pectineus')],
  muscles: 'adducteurs, obliques',
  regression: 'Allongé, serrer un coussin entre les genoux, 5 × 10 s.',
  harder: 'La cheville sur l’assise (levier long), 3 × 30 s.',
}

const deadBug: HomeExercise = {
  id: 'dead_bug',
  name: 'Dead bug',
  cue: 'Bras et jambe opposés s’allongent ensemble en expirant, le bas du dos reste plaqué au sol.',
  sets: 2,
  reps: 8,
  seconds: null,
  per_side: true,
  tempo: '2-1-2',
  rest_s: 30,
  primary: CORE,
  secondary: [...OBLIQUES, ...HIP_FLEXORS],
  muscles: 'abdominaux profonds',
  regression: 'Seulement les jambes, genoux fléchis.',
  harder: 'Tempo 4-1-4.',
}

const clamshell: HomeExercise = {
  id: 'clamshell',
  name: 'Coquillage (clamshell)',
  cue: 'Allongé sur le côté, genoux fléchis, pieds joints : le genou du dessus s’ouvre sans que le bassin bascule en arrière.',
  sets: 3,
  reps: 15,
  seconds: null,
  per_side: true,
  tempo: '2-1-2',
  rest_s: 30,
  primary: both('gluteus_medius', 'gluteus_minimus', 'piriformis'),
  secondary: both(
    'obturator_internus',
    'superior_gemellus',
    'inferior_gemellus',
    'quadratus_femoris'
  ),
  muscles: 'moyen fessier, rotateurs de hanche',
  regression: 'Amplitude réduite.',
  harder: 'Pause de 3 s genou ouvert, puis les pieds décollés du sol.',
}

const plank: HomeExercise = {
  id: 'forearm_plank',
  name: 'Planche sur les avant-bras',
  cue: 'Coudes sous les épaules, le corps aligné des talons à la tête, fessiers serrés, respire.',
  sets: 2,
  reps: null,
  seconds: 40,
  per_side: false,
  tempo: null,
  rest_s: 30,
  primary: CORE,
  secondary: [...OBLIQUES, ...both('gluteus_maximus')],
  muscles: 'abdominaux, fessiers',
  regression: 'Genoux au sol.',
  harder: 'Les pieds sur la chaise, 3 × 30 s.',
}

const superman: HomeExercise = {
  id: 'prone_back_extension',
  name: 'Superman',
  cue: 'À plat ventre, bras devant : décolle bras et jambes 2 s, le regard vers le sol.',
  sets: 3,
  reps: 10,
  seconds: null,
  per_side: false,
  tempo: '1-2-1',
  rest_s: 30,
  primary: ERECTORS,
  secondary: [...both('gluteus_maximus'), ...HAMSTRINGS],
  muscles: 'lombaires, fessiers',
  regression: 'Bras le long du corps, seulement le buste.',
  harder: 'Pause de 4 s en haut.',
}

const chairSquat: HomeExercise = {
  id: 'chair_squat',
  name: 'Squat sur la chaise (assis-debout sans les mains)',
  cue: 'Descends en 3 s jusqu’à effleurer l’assise, remonte d’un coup sans t’aider des mains, genoux dans l’axe des pieds.',
  sets: 1,
  reps: 12,
  seconds: null,
  per_side: false,
  tempo: '3-0-1',
  rest_s: 15,
  primary: [...QUADS, ...both('gluteus_maximus')],
  secondary: both('adductor_magnus', 'patellar_ligament'),
  muscles: 'quadriceps, fessiers',
  regression: 'Une chaise plus haute (un coussin dessus).',
  harder: 'Sur une jambe, l’autre tendue devant.',
}

const inclinePushUp = (sets: number, reps: number, rest_s: number): HomeExercise => ({
  id: 'incline_push_up',
  name: 'Pompes inclinées, mains sur l’assise',
  cue: 'Mains au bord de l’assise, le corps gainé en planche, la poitrine descend jusqu’à l’assise, coudes à 45°.',
  sets,
  reps,
  seconds: null,
  per_side: false,
  tempo: '2-0-1',
  rest_s,
  primary: [],
  secondary: CORE,
  muscles: 'pectoraux, triceps, épaules',
  regression: 'Mains sur un plan plus haut (le dossier, une table).',
  harder: 'Pompes au sol, puis les pieds sur la chaise.',
})

const reverseLunge: HomeExercise = {
  id: 'reverse_lunge',
  name: 'Fente arrière alternée',
  cue: 'Un grand pas en arrière, le genou arrière frôle le sol, pousse sur le talon avant pour revenir.',
  sets: 1,
  reps: 8,
  seconds: null,
  per_side: true,
  tempo: '2-0-1',
  rest_s: 15,
  primary: [...QUADS, ...both('gluteus_maximus')],
  secondary: both('adductor_magnus', 'gluteus_medius', 'patellar_ligament'),
  muscles: 'quadriceps, fessiers',
  regression: 'Amplitude réduite, une main sur le dossier.',
  harder: 'Descente en 3 s.',
}

const dips = (sets: number, reps: number, rest_s: number): HomeExercise => ({
  id: 'chair_dips',
  name: 'Dips sur la chaise',
  cue: 'Mains au bord de l’assise, doigts vers l’avant, les fesses près de la chaise : descends jusqu’à 90° aux coudes, épaules basses.',
  sets,
  reps,
  seconds: null,
  per_side: false,
  tempo: '2-0-1',
  rest_s,
  primary: [],
  secondary: [],
  muscles: 'triceps, épaules, pectoraux',
  regression: 'Genoux fléchis, les pieds plus près.',
  harder: 'Jambes tendues, puis les pieds sur une autre chaise.',
})

const mountainClimber: HomeExercise = {
  id: 'incline_mountain_climber',
  name: 'Grimpeur, mains sur l’assise',
  cue: 'En planche, les mains sur l’assise, ramène un genou puis l’autre vers la poitrine, vite mais le bassin stable.',
  sets: 1,
  reps: null,
  seconds: 30,
  per_side: false,
  tempo: null,
  rest_s: 15,
  primary: [...CORE, ...HIP_FLEXORS],
  secondary: [...both('rectus_femoris'), ...OBLIQUES],
  muscles: 'abdominaux, fléchisseurs de hanche',
  regression: 'Lentement, un genou à la fois.',
  harder: 'Les mains au sol.',
}

const gluteBridge: HomeExercise = {
  id: 'glute_bridge',
  name: 'Pont fessier',
  cue: 'Allongé, pieds à plat près des fesses, le bassin monte jusqu’à l’alignement genoux-épaules, 1 s serré en haut.',
  sets: 1,
  reps: 15,
  seconds: null,
  per_side: false,
  tempo: '2-1-1',
  rest_s: 0,
  primary: both('gluteus_maximus'),
  secondary: HAMSTRINGS,
  muscles: 'fessiers, ischios',
  regression: 'Amplitude réduite.',
  harder: 'Sur une jambe.',
}

const pikePushUp: HomeExercise = {
  id: 'pike_push_up',
  name: 'Pompes piquées',
  cue: 'En V inversé, mains au sol écartées des épaules : la tête descend vers le sol entre les mains, puis pousse.',
  sets: 3,
  reps: 8,
  seconds: null,
  per_side: false,
  tempo: '2-0-1',
  rest_s: 60,
  primary: [],
  secondary: [],
  muscles: 'épaules, triceps',
  regression: 'Les mains sur l’assise.',
  harder: 'Les pieds sur la chaise.',
}

const shoulderTaps: HomeExercise = {
  id: 'plank_shoulder_tap',
  name: 'Planche, touchers d’épaule',
  cue: 'En planche bras tendus, pieds écartés : une main touche l’épaule opposée sans que le bassin bascule.',
  sets: 3,
  reps: 10,
  seconds: null,
  per_side: true,
  tempo: null,
  rest_s: 30,
  primary: CORE,
  secondary: OBLIQUES,
  muscles: 'abdominaux, épaules',
  regression: 'Les mains sur l’assise.',
  harder: 'Les pieds plus serrés.',
}

const ytw: HomeExercise = {
  id: 'prone_ytw',
  name: 'Y-T-W à plat ventre',
  cue: 'À plat ventre, le front sur une serviette : les bras décollent en Y, puis en T, puis en W, pouces vers le plafond, 2 s chaque.',
  sets: 3,
  reps: 6,
  seconds: null,
  per_side: false,
  tempo: '1-2-1',
  rest_s: 30,
  primary: [],
  secondary: both('longissimus_thoracis', 'iliocostalis_lumborum'),
  muscles: 'haut du dos, arrière des épaules',
  regression: 'Seulement le T.',
  harder: 'Pause de 4 s.',
}

const sidePlank: HomeExercise = {
  id: 'side_plank',
  name: 'Gainage latéral',
  cue: 'Sur le coude, les pieds empilés, le corps aligné ; le bassin ne descend pas.',
  sets: 3,
  reps: null,
  seconds: 30,
  per_side: true,
  tempo: null,
  rest_s: 30,
  primary: [...OBLIQUES, ...both('quadratus_lumborum')],
  secondary: both('gluteus_medius'),
  muscles: 'obliques, carré des lombes',
  regression: 'Sur les genoux.',
  harder: 'La jambe du dessus levée.',
}

const hollowHold: HomeExercise = {
  id: 'hollow_hold',
  name: 'Hollow hold',
  cue: 'Sur le dos, lombaires plaquées, jambes et épaules décollées, bras tendus derrière la tête.',
  sets: 3,
  reps: null,
  seconds: 25,
  per_side: false,
  tempo: null,
  rest_s: 30,
  primary: CORE,
  secondary: [...HIP_FLEXORS, ...both('rectus_femoris')],
  muscles: 'abdominaux',
  regression: 'Genoux fléchis, bras le long du corps.',
  harder: 'Bras et jambes plus bas.',
}

// --- The sessions

export const HOME_SESSIONS: ReadonlyArray<HomeSession> = [
  {
    id: 'chaise-jambes',
    name: 'Jambes de coureur',
    focus:
      'Quadriceps et tendon rotulien en lent, fessiers, ischios, mollets : la séance A sans salle',
    format: 'sets',
    rounds: 1,
    round_rest_s: 0,
    warmup: [
      drill('Marche sur place, genoux hauts', 60, 'Bras actifs, le rythme monte peu à peu.'),
      drill(
        'Balancier de jambe avant-arrière',
        30,
        'Une main sur le dossier, la jambe balance détendue, de plus en plus haut.',
        true
      ),
      drill('Squats lents', 45, 'Une dizaine, descente 3 s, sans charge.'),
      drill('Montées sur pointes', 30, 'Deux pieds, souple.'),
    ],
    exercises: [splitSquat, stepUp, wallSit, singleLegRdl, calfRaise, soleusRaise],
    cooldown: [
      drill(
        'Étirement des quadriceps debout',
        30,
        'Une main sur le dossier, le talon vers la fesse, genoux serrés.',
        true
      ),
      drill('Ischios, talon sur la chaise', 30, 'Jambe tendue, dos droit, penche-toi.', true),
      drill('Mollets contre le mur', 30, 'Jambe arrière tendue, talon au sol.', true),
    ],
  },
  {
    id: 'chaise-hanches',
    name: 'Hanches et gainage',
    focus: 'Moyen fessier, adducteurs, rotateurs de hanche, tronc : la séance B sans salle',
    format: 'sets',
    rounds: 1,
    round_rest_s: 0,
    warmup: [
      drill(
        'Cercles de bassin',
        30,
        'Mains sur les hanches, le bassin dessine de grands cercles, dans un sens puis dans l’autre.'
      ),
      drill('Fentes latérales lentes', 45, 'D’un côté puis de l’autre, le buste droit.'),
      drill('Bird dog', 45, 'À quatre pattes, bras et jambe opposés s’allongent, 2 s.', false),
    ],
    exercises: [sidePlankAbduction, copenhagen, chairBridge, clamshell, deadBug, plank, superman],
    cooldown: [
      drill('Pigeon au sol', 45, 'Le tibia avant en travers, le buste descend.', true),
      drill(
        'Fente du psoas, genou au sol',
        30,
        'Une main sur la chaise, le bassin avance, fessier serré.',
        true
      ),
      drill('Papillon assis', 45, 'Plantes de pieds jointes, les genoux descendent.'),
    ],
  },
  {
    id: 'chaise-express',
    name: 'Circuit express',
    focus: 'Tout le corps en 20 min : six exercices enchaînés, trois tours',
    format: 'circuit',
    rounds: 3,
    round_rest_s: 90,
    warmup: [
      drill('Jumping jacks', 60, 'Bras et jambes s’écartent et se referment ensemble, souple.'),
      drill('Fentes avant alternées', 45, 'Lentes, le genou arrière frôle le sol, le buste droit.'),
    ],
    exercises: [
      chairSquat,
      inclinePushUp(1, 10, 15),
      reverseLunge,
      dips(1, 10, 15),
      mountainClimber,
      gluteBridge,
    ],
    cooldown: [
      drill(
        'Respiration, allongé',
        60,
        'Sur le dos, les jambes allongées, les mains sur le ventre : il se gonfle à l’inspiration, expire longuement.'
      ),
      drill('Chaîne arrière, debout', 45, 'Les mains vers le sol, genoux souples.'),
    ],
  },
  {
    id: 'chaise-haut',
    name: 'Haut du corps et tronc',
    focus: 'Pectoraux, épaules, triceps, haut du dos et gainage : la posture des fins de course',
    format: 'sets',
    rounds: 1,
    round_rest_s: 0,
    warmup: [
      drill('Cercles de bras', 30, 'Petits puis grands, dans les deux sens.'),
      drill('Pompes contre le mur', 45, 'Une quinzaine, tranquilles.'),
    ],
    exercises: [
      inclinePushUp(3, 12, 60),
      dips(3, 10, 60),
      pikePushUp,
      shoulderTaps,
      ytw,
      sidePlank,
      hollowHold,
    ],
    cooldown: [
      drill(
        'Ouvertures de poitrine',
        30,
        'Debout, bras tendus devant à hauteur d’épaule : ils s’ouvrent en arrière, puis reviennent.'
      ),
      drill('Posture de l’enfant', 45, 'Fesses sur les talons, bras devant.'),
    ],
  },
  {
    id: 'mobilite',
    name: 'Mobilité du coureur',
    focus:
      'Chevilles, hanches, ischios, dos : un quart d’heure les jours faciles ou après un footing',
    format: 'sets',
    rounds: 1,
    round_rest_s: 0,
    warmup: [],
    exercises: [],
    cooldown: [
      drill('Cercles de cheville', 30, 'Assis sur la chaise, le pied dessine des cercles.', true),
      drill(
        'Genou au mur (cheville)',
        45,
        'Face au mur, le genou avance au-dessus des orteils, talon au sol.',
        true
      ),
      drill(
        'Fente du psoas, genou au sol',
        45,
        'Une main sur la chaise, le bassin avance, fessier serré.',
        true
      ),
      drill('Ischios, talon sur la chaise', 45, 'Jambe tendue, dos droit, penche-toi.', true),
      drill('Pigeon au sol', 60, 'Le tibia avant en travers, le buste descend.', true),
      drill(
        'Enfilage d’aiguille, à quatre pattes',
        30,
        'Une main glisse sous l’autre bras, l’épaule descend vers le sol, puis le bras remonte.',
        true
      ),
      drill(
        'Squat profond, mains jointes',
        60,
        'Accroupi, les talons au sol, les paumes jointes devant la poitrine, les coudes écartent les genoux.'
      ),
      drill('Papillon assis', 45, 'Plantes de pieds jointes, les genoux descendent.'),
    ],
  },
]

export const HOME_EQUIPMENT_NOTE = CHAIR

export const homeSession = (id: string): HomeSession | null =>
  HOME_SESSIONS.find((session) => session.id === id) ?? null
