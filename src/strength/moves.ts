// The exercises Garmin does not animate exactly, drawn here as a line figure doing them, without
// imports (the browser draws them): a body of rigid segments in profile, from the front or from
// above, its feet and
// hands set where they go (inverse kinematics) or its limbs at given angles, the poses of a
// movement at their seconds, eased between, looping; the chair, the wall, the step, the cable.
// Metres, y up, the floor at 0, the figure facing +x; angles in degrees, counter-clockwise from +x.

export type Vec = readonly [number, number]

// The body's segments (an adult of about 1.75 m)
export const BODY = {
  trunk: 0.5,
  neck: 0.07,
  head: 0.105,
  upperArm: 0.29,
  forearm: 0.27,
  thigh: 0.44,
  shin: 0.43,
  foot: 0.17,
  // Seen from above: half the shoulders' and the hips' width
  shoulders: 0.18,
  hips: 0.09,
} as const

// A limb: where its end goes (an ankle, a wrist) and the side its middle joint bends to (1: to
// the left of the line from its root to its end, -1: to the right), or its two segments' angles
export type Limb =
  | { readonly to: Vec; readonly bend: 1 | -1 }
  | { readonly angles: readonly [number, number] }

export interface Side {
  readonly arm: Limb
  readonly leg: Limb
  // The foot's angle (0: toes forward, flat); NaN: pointing at the viewer, not drawn
  readonly foot: number
}

export interface Pose {
  readonly hip: Vec
  // From the hips to the shoulders: 90 standing
  readonly trunk: number
  readonly near: Side
  readonly far: Side
}

export type Prop =
  // A chair seen from its side: its backrest at x, its seat going one way from it
  | { readonly kind: 'chair'; readonly back: number; readonly seat: 1 | -1 }
  | { readonly kind: 'wall'; readonly x: number }
  | { readonly kind: 'step'; readonly from: number; readonly to: number; readonly height: number }
  // What holds the ankles of a Nordic curl
  | { readonly kind: 'pad'; readonly at: Vec }
  // A cable from its pulley to the hands
  | { readonly kind: 'cable'; readonly from: Vec }
  // What the hands hold: a dumbbell in each, one dumbbell in the near hand, a barbell end-on
  | { readonly kind: 'dumbbells' | 'dumbbell' | 'barbell' }
  // A seated calf machine's pad on the knees
  | { readonly kind: 'knee-pad' }

export interface Move {
  // side: in profile, on the floor; front: facing the viewer, on the floor; above: seen from
  // above, lying face down
  readonly view: 'side' | 'front' | 'above'
  readonly props: ReadonlyArray<Prop>
  // The poses at their seconds, the first at 0; the loop starts again after the last
  readonly keys: ReadonlyArray<{ readonly at: number; readonly pose: Pose }>
}

const rad = (deg: number) => (deg * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI
export const dir = (angle: number): Vec => [Math.cos(rad(angle)), Math.sin(rad(angle))]
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]]
const scale = (v: Vec, k: number): Vec => [v[0] * k, v[1] * k]
const angleOf = (from: Vec, to: Vec) => deg(Math.atan2(to[1] - from[1], to[0] - from[0]))
const distance = (a: Vec, b: Vec) => Math.hypot(b[0] - a[0], b[1] - a[1])

// The two angles of a limb from `root` reaching for `to` (as far as it goes, straight past it)
export const reach = (root: Vec, to: Vec, upper: number, lower: number, bend: 1 | -1) => {
  const d = Math.min(
    Math.max(distance(root, to), Math.abs(upper - lower) + 1e-6),
    upper + lower - 1e-6
  )
  const base = angleOf(root, to)
  const inner = deg(Math.acos((upper * upper + d * d - lower * lower) / (2 * upper * d)))
  const first = base + bend * inner
  const joint = add(root, scale(dir(first), upper))
  return [first, angleOf(joint, add(root, scale(dir(base), d)))] as const
}

// A limb's two angles, solved when it reaches for a point
const anglesOf = (limb: Limb, root: Vec, upper: number, lower: number) =>
  'angles' in limb ? limb.angles : reach(root, limb.to, upper, lower, limb.bend)

export interface Segments {
  readonly shoulder: { readonly near: Vec; readonly far: Vec }
  readonly hip: { readonly near: Vec; readonly far: Vec }
  readonly head: Vec
  // Toward the face, for its mark
  readonly face: Vec
  readonly arms: { readonly near: ReadonlyArray<Vec>; readonly far: ReadonlyArray<Vec> }
  readonly legs: { readonly near: ReadonlyArray<Vec>; readonly far: ReadonlyArray<Vec> }
}

// Where each joint is: the trunk from the hips, then the limbs from their roots (seen from above,
// the near ones on the left of the trunk, the far ones on its right)
export const segmentsOf = (pose: Pose, view: Move['view']): Segments => {
  const up = dir(pose.trunk)
  const shoulderMid = add(pose.hip, scale(up, BODY.trunk))
  const left: Vec = [-up[1], up[0]]
  const apart = (point: Vec, half: number, side: 1 | -1): Vec =>
    view === 'side' ? point : add(point, scale(left, half * side))
  const shoulder = {
    near: apart(shoulderMid, BODY.shoulders, 1),
    far: apart(shoulderMid, BODY.shoulders, -1),
  }
  const hip = { near: apart(pose.hip, BODY.hips, 1), far: apart(pose.hip, BODY.hips, -1) }
  const limb = (root: Vec, limbOf: Limb, upper: number, lower: number) => {
    const [a, b] = anglesOf(limbOf, root, upper, lower)
    const joint = add(root, scale(dir(a), upper))
    return [root, joint, add(joint, scale(dir(b), lower))] as const
  }
  const leg = (root: Vec, side: Side) => {
    const [a, b, c] = limb(root, side.leg, BODY.thigh, BODY.shin)
    return Number.isFinite(side.foot)
      ? [a, b, c, add(c, scale(dir(side.foot), BODY.foot))]
      : [a, b, c]
  }
  return {
    shoulder,
    hip,
    head: add(shoulderMid, scale(up, BODY.neck + BODY.head)),
    face: [up[1], -up[0]],
    arms: {
      near: limb(shoulder.near, pose.near.arm, BODY.upperArm, BODY.forearm),
      far: limb(shoulder.far, pose.far.arm, BODY.upperArm, BODY.forearm),
    },
    legs: { near: leg(hip.near, pose.near), far: leg(hip.far, pose.far) },
  }
}

// --- Between two poses

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const lerpVec = (a: Vec, b: Vec, t: number): Vec => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
// The short way round
const lerpAngle = (a: number, b: number, t: number) =>
  a + (((((b - a) % 360) + 540) % 360) - 180) * t
const ease = (t: number) => t * t * (3 - 2 * t)

const lerpLimb = (
  a: Limb,
  b: Limb,
  t: number,
  roots: readonly [Vec, Vec],
  upper: number,
  lower: number
): Limb => {
  // Both reaching: the end slides between the two points (a foot stays planted)
  if ('to' in a && 'to' in b) return { to: lerpVec(a.to, b.to, t), bend: t < 0.5 ? a.bend : b.bend }
  const [a1, a2] = anglesOf(a, roots[0], upper, lower)
  const [b1, b2] = anglesOf(b, roots[1], upper, lower)
  return { angles: [lerpAngle(a1, b1, t), lerpAngle(a2, b2, t)] }
}

const between = (a: Pose, b: Pose, t: number, view: Move['view']): Pose => {
  const sa = segmentsOf(a, view)
  const sb = segmentsOf(b, view)
  const side = (key: 'near' | 'far'): Side => ({
    arm: lerpLimb(
      a[key].arm,
      b[key].arm,
      t,
      [sa.shoulder[key], sb.shoulder[key]],
      BODY.upperArm,
      BODY.forearm
    ),
    leg: lerpLimb(a[key].leg, b[key].leg, t, [sa.hip[key], sb.hip[key]], BODY.thigh, BODY.shin),
    foot:
      Number.isFinite(a[key].foot) && Number.isFinite(b[key].foot)
        ? lerpAngle(a[key].foot, b[key].foot, t)
        : Number.NaN,
  })
  return {
    hip: lerpVec(a.hip, b.hip, t),
    trunk: lerpAngle(a.trunk, b.trunk, t),
    near: side('near'),
    far: side('far'),
  }
}

// The loop's length: its last pose's second
export const lengthOf = (move: Move) => move.keys.at(-1)?.at ?? 0

// The pose at `seconds` into the loop, eased between the two around it
export const poseAt = (move: Move, seconds: number): Pose => {
  const length = lengthOf(move)
  const t = length > 0 ? ((seconds % length) + length) % length : 0
  const next = move.keys.findIndex((key) => key.at > t)
  const after = move.keys[next === -1 ? move.keys.length - 1 : next]
  const before = move.keys[next <= 0 ? 0 : next - 1]
  if (before === undefined || after === undefined) throw new Error('a move without poses')
  if (after.at <= before.at) return after.pose
  return between(before.pose, after.pose, ease((t - before.at) / (after.at - before.at)), move.view)
}

// --- The moves

type SideOf = Partial<Side>
const side = (arm: Limb, leg: Limb, foot = 0): Side => ({ arm, leg, foot })
const to = (x: number, y: number, bend: 1 | -1): Limb => ({ to: [x, y], bend })
const angles = (a: number, b: number): Limb => ({ angles: [a, b] })

// Standing at x, its arms hanging, its knees soft
const standing = (
  x: number,
  patch: { near?: SideOf; far?: SideOf; hip?: Vec; trunk?: number } = {}
): Pose => ({
  hip: patch.hip ?? [x, 0.95],
  trunk: patch.trunk ?? 90,
  near: { ...side(to(x + 0.04, 0.9, -1), to(x + 0.03, 0.08, 1)), ...patch.near },
  far: { ...side(to(x - 0.02, 0.9, -1), to(x - 0.03, 0.08, 1)), ...patch.far },
})

// Dead bug: on the back, arms and knees up; an arm and the opposite leg reach out slowly
const DEAD_BUG_TABLE: Pose = {
  hip: [0.15, 0.11],
  trunk: 180,
  near: side(to(-0.33, 0.66, 1), to(0.58, 0.55, 1), 90),
  far: side(to(-0.37, 0.66, 1), to(0.56, 0.55, 1), 90),
}
const deadBugOut = (leg: 'near' | 'far'): Pose => {
  const arm = leg === 'near' ? 'far' : 'near'
  return {
    ...DEAD_BUG_TABLE,
    [leg]: { ...DEAD_BUG_TABLE[leg], leg: to(1.0, 0.18, 1), foot: 60 },
    [arm]: { ...DEAD_BUG_TABLE[arm], arm: to(-0.92, 0.17, 1) },
  }
}

// Nordic curl: kneeling, the ankles held, the body falls forward as one line as slowly as it can,
// the hands catch it, push back
const nordic = (theta: number, hands: 'chest' | 'floor'): Pose => {
  const knee: Vec = [0, 0.06]
  const hip = add(knee, scale(dir(theta), BODY.thigh))
  const shoulder = add(hip, scale(dir(theta), BODY.trunk))
  const arm = hands === 'chest' ? angles(theta - 190, theta - 60) : to(shoulder[0] + 0.1, 0.04, -1)
  return {
    hip,
    trunk: theta,
    near: side(arm, angles(theta + 180, 180), 180),
    far: side(arm, angles(theta + 180, 180), 180),
  }
}

// Pallof press: standing side-on to the pulley, the hands press out from the chest and come back
const pallof = (out: number): Pose =>
  standing(0, {
    hip: [0, 0.91],
    near: { arm: to(0.14 + out, 1.17, -1), leg: to(0.08, 0.08, 1) },
    far: { arm: to(0.12 + out, 1.15, -1), leg: to(-0.1, 0.08, 1) },
  })

// Step-down: standing on a step, the free heel lowers to the floor in front in 4 s
const stepDown = (low: boolean): Pose => ({
  hip: low ? [-0.09, 0.91] : [0, 1.15],
  trunk: low ? 74 : 88,
  near: side(low ? to(0.35, 1.08, -1) : to(0.1, 1.0, -1), to(0, 0.28, 1)),
  far: side(
    low ? to(0.38, 1.05, -1) : to(0.08, 1.02, -1),
    low ? to(0.21, 0.09, 1) : to(0.24, 0.36, 1),
    low ? 10 : -10
  ),
})

// Single-leg sit to stand: on one leg in front of the chair, sitting down on it in 4 s
const SIT: Pose = {
  hip: [-0.24, 0.53],
  trunk: 72,
  near: side(to(0.32, 0.92, -1), to(0.12, 0.08, 1)),
  far: side(to(0.3, 0.9, -1), to(0.62, 0.3, 1), 10),
}

// Chair dips: hands on the seat behind, the body lowers until the elbows are at 90°
const dip = (low: boolean): Pose => ({
  hip: low ? [-0.12, 0.3] : [-0.16, 0.53],
  trunk: low ? 86 : 90,
  near: side(to(-0.22, 0.47, -1), to(0.48, 0.08, 1)),
  far: side(to(-0.24, 0.47, -1), to(0.44, 0.08, 1)),
})

// Y-T-W, seen from above: lying face down, the arms draw a Y, a T, then a W
const PRONE: Pose = {
  hip: [-0.3, 0],
  trunk: 0,
  near: side(to(-0.36, 0.24, -1), to(-1.17, 0.11, 1), 0),
  far: side(to(-0.36, -0.24, 1), to(-1.17, -0.11, -1), 0),
}
const ytw = (letter: 'Y' | 'T' | 'W'): Pose => {
  const hands = { Y: [0.68, 0.48], T: [0.2, 0.74], W: [0.4, 0.4] } as const
  const [x, y] = hands[letter]
  return {
    ...PRONE,
    near: { ...PRONE.near, arm: to(x, y, 1) },
    far: { ...PRONE.far, arm: to(x, -y, -1) },
  }
}

// The standing quadriceps stretch: a hand on the chair's back, the other brings the heel up
const quad = (held: boolean): Pose =>
  standing(0, {
    near: held
      ? { arm: to(-0.17, 0.9, -1), leg: angles(-92, 112), foot: 200 }
      : { arm: to(0.04, 0.9, -1) },
    far: { arm: to(0.24, 0.9, 1) },
  })

// Leg swings: a hand on the chair's back, the near leg straight, swinging back and forth
const swing = (angle: number): Pose =>
  standing(0, {
    near: { leg: angles(angle, angle), foot: angle + 90 },
    far: { arm: to(0.24, 0.9, 1) },
  })

// Calf stretch at the wall: hands on it, the front knee bends, the back heel stays down
const calfWall = (held: boolean): Pose =>
  held
    ? {
        hip: [0.06, 0.88],
        trunk: 70,
        near: side(to(0.6, 1.3, -1), to(0.36, 0.08, 1)),
        far: side(to(0.6, 1.25, -1), to(-0.46, 0.08, 1), -5),
      }
    : standing(0, { near: { arm: to(0.6, 1.3, -1) }, far: { arm: to(0.6, 1.25, -1) } })

// Marching on the spot, knees high, the opposite arm forward
const march = (up: 'near' | 'far' | null): Pose => {
  const lifted = (key: 'near' | 'far') => up === key
  return standing(0, {
    near: {
      leg: lifted('near') ? angles(0, -95) : to(0.03, 0.08, 1),
      arm: lifted('far') ? angles(-60, 20) : angles(-115, -80),
      foot: lifted('near') ? -15 : 0,
    },
    far: {
      leg: lifted('far') ? angles(0, -95) : to(-0.03, 0.08, 1),
      arm: lifted('near') ? angles(-60, 20) : angles(-115, -80),
      foot: lifted('far') ? -15 : 0,
    },
  })
}

// The chair's seat depth and height, its backrest's top
export const CHAIR = { depth: 0.42, seat: 0.45, back: 0.9 } as const
// A chair behind the figure, its seat's front edge at x
const chairBehind = (x: number): Prop => ({ kind: 'chair', back: x - CHAIR.depth, seat: 1 })
// A chair in front, its backrest at x for a hand to hold
const chairToHold = (x: number): Prop => ({ kind: 'chair', back: x, seat: 1 })

// --- More moves, each the exercise exactly (one leg when it is one leg, the knee bent when it is)

const HANG = angles(-90, -90)
const NO_FOOT = Number.NaN
// A box seen from its side: a bench, a seat, a step, a platform
const box = (from: number, toX: number, height: number): Prop => ({
  kind: 'step',
  from,
  to: toX,
  height,
})
// A foot pinned at its toe, its heel down (angle) or up: where its ankle is
const ankleFor = (toe: Vec, foot: number): Vec => add(toe, scale(dir(foot), -BODY.foot))

// Bulgarian split squat: the rear foot's top on the bench or the chair, down in 3 s, up in 3 s
const bulgarian = (low: boolean, arms: Limb): Pose => ({
  hip: low ? [-0.12, 0.56] : [-0.06, 0.93],
  trunk: low ? 78 : 84,
  near: side(arms, to(0.28, 0.08, 1)),
  far: side(arms, to(-0.55, 0.5, 1), 185),
})

// Romanian deadlift with a barbell: hips back, the knees soft, the bar down to mid-shin
const rdl = (low: boolean): Pose => ({
  hip: low ? [-0.24, 0.84] : [-0.02, 0.93],
  trunk: low ? 18 : 90,
  near: side(HANG, to(0.03, 0.08, 1)),
  far: side(HANG, to(-0.03, 0.08, 1)),
})

// Single-leg Romanian deadlift, a hand on the chair's backrest beside: the free leg goes back as
// the trunk goes forward, one line
const singleRdl = (low: boolean): Pose => ({
  hip: low ? [-0.14, 0.88] : [0, 0.94],
  trunk: low ? 4 : 88,
  near: side(to(0.1, 0.92, 1), to(0, 0.08, 1)),
  far: low ? side(HANG, angles(184, 184), 274) : side(HANG, to(-0.08, 0.14, 1), -10),
})

// The free foot of a single-leg calf raise, hooked behind the working one
const HOOKED: Side = side(HANG, angles(-100, 188), 275)

// Single-leg calf raise on a step's edge, the dumbbell in the near hand, the other on a wall
const STEP_TOE: Vec = [0.04, 0.2]
const calfStep = (up: boolean): Pose => {
  const ankle = ankleFor(STEP_TOE, up ? -50 : 28)
  return {
    hip: [ankle[0] - 0.02, ankle[1] + 0.865],
    trunk: 90,
    near: side(HANG, to(ankle[0], ankle[1], 1), up ? -50 : 28),
    far: { ...HOOKED, arm: to(0.6, 1.25, -1) },
  }
}

// Single-leg calf raise on the floor, a hand on the chair's backrest; the knee straight, or bent
// 30-40° all along (the soleus)
const FLOOR_TOE: Vec = [0.14, 0.02]
const calfFloor = (up: boolean, bent: boolean): Pose => {
  const ankle = ankleFor(FLOOR_TOE, up ? -62 : -20)
  return {
    hip: bent ? [ankle[0] - 0.1, ankle[1] + 0.77] : [ankle[0] - 0.02, ankle[1] + 0.865],
    trunk: 88,
    near: side(to(0.26, 0.92, 1), to(ankle[0], ankle[1], 1), up ? -62 : -20),
    far: HOOKED,
  }
}

// Seated calf raise at the machine: the knees under the pad, the balls of the feet on the
// platform, the heels rise
const SEATED_TOE: Vec = [0.44, 0.16]
const calfSeated = (up: boolean): Pose => {
  const ankle = ankleFor(SEATED_TOE, up ? -40 : 25)
  const hands = up ? to(0.2, 0.78, -1) : to(0.2, 0.64, -1)
  return {
    hip: [-0.15, 0.53],
    trunk: 92,
    near: side(hands, to(ankle[0], ankle[1], 1), up ? -40 : 25),
    far: side(hands, to(ankle[0] - 0.02, ankle[1], 1), up ? -40 : 25),
  }
}

// Both feet, on the floor: heels up, heels down
const calfDouble = (up: boolean): Pose => {
  const ankle = ankleFor(FLOOR_TOE, up ? -62 : -20)
  return {
    hip: [ankle[0] - 0.02, ankle[1] + 0.865],
    trunk: 90,
    near: side(HANG, to(ankle[0], ankle[1], 1), up ? -62 : -20),
    far: side(HANG, to(ankle[0] - 0.04, ankle[1], 1), up ? -62 : -20),
  }
}

// Side plank on the forearm, seen from the front: the body one line from the feet to the head;
// the top leg stacked, or lifted
const sidePlank = (hips: 'down' | 'up', top: 'stacked' | 'lifted'): Pose => ({
  hip: hips === 'up' ? [-0.04, 0.39] : [-0.04, 0.2],
  trunk: hips === 'up' ? 16 : 8,
  near: side(
    to(0.0, hips === 'up' ? 0.52 : 0.36, -1),
    top === 'lifted' ? to(-0.87, 0.8, 1) : to(-0.86, 0.17, 1),
    NO_FOOT
  ),
  far: side(to(0.76, 0.06, -1), to(-0.85, 0.06, 1), NO_FOOT),
})

// Copenhagen plank, seen from the front: the top leg on the bench or the chair, the bottom leg
// free under it, the forearm on the floor
const copenhagen = (up: boolean): Pose => ({
  hip: up ? [-0.053, 0.476] : [-0.06, 0.2],
  trunk: 6,
  near: side(to(0.0, up ? 0.6 : 0.34, -1), to(-0.9, 0.53, 1), NO_FOOT),
  far: side(to(0.73, 0.06, -1), up ? to(-0.85, 0.06, 1) : to(-0.8, 0.06, 1), NO_FOOT),
})

// Lying on the back, the heels on the chair's seat (in front of the feet)
const ARMS_ON_FLOOR = angles(-2, -2)
const bridgeChair = (up: boolean, near: Limb, far: Limb, farFoot = 75): Pose => ({
  hip: up ? [-0.05, 0.42] : [0, 0.11],
  trunk: up ? 214 : 180,
  near: side(ARMS_ON_FLOOR, near, 75),
  far: side(ARMS_ON_FLOOR, far, farFoot),
})
const HEEL_NEAR = to(0.66, 0.53, 1)
const HEEL_FAR = to(0.62, 0.53, 1)

// High plank, the hands under the shoulders, the body one line
const PLANK_HIP: Vec = [-0.047, 0.411]
const highPlank = (tap: 'near' | 'far' | null): Pose => ({
  hip: PLANK_HIP,
  trunk: 21,
  near: side(tap === 'near' ? to(0.34, 0.62, 1) : to(0.42, 0.03, -1), to(-0.86, 0.1, 1), -45),
  far: side(tap === 'far' ? to(0.34, 0.62, 1) : to(0.4, 0.03, -1), to(-0.88, 0.1, 1), -45),
})

// Pogo hops: stiff ankles, short contacts
const pogo = (air: boolean): Pose => ({
  hip: air ? [0, 1.03] : [0, 0.95],
  trunk: 90,
  near: side(angles(-100, -60), to(0.02, air ? 0.16 : 0.08, 1), air ? -35 : -10),
  far: side(angles(-96, -64), to(-0.02, air ? 0.16 : 0.08, 1), air ? -35 : -10),
})

// Step-up onto the chair (its seat toward the figure), down in 3 s
const stepUp = (up: boolean): Pose => ({
  hip: up ? [0.36, 1.39] : [-0.02, 0.95],
  trunk: up ? 86 : 84,
  near: side(HANG, to(0.38, 0.53, 1)),
  far: side(HANG, up ? to(0.3, 0.68, 1) : to(-0.06, 0.08, 1), up ? -20 : 0),
})

// Wall sit: the back against the wall, the thighs near level
const wallSit = (down: boolean): Pose => ({
  hip: down ? [-0.25, 0.48] : [-0.25, 0.93],
  trunk: 90,
  near: side(down ? to(0.05, 0.56, -1) : HANG, down ? to(0.22, 0.08, 1) : to(0.08, 0.08, 1)),
  far: side(down ? to(0.03, 0.56, -1) : HANG, down ? to(0.18, 0.08, 1) : to(0.04, 0.08, 1)),
})

// Forearm plank: the elbows under the shoulders, the body one line, held
const forearmPlank = (up: boolean): Pose => ({
  hip: up ? [-0.092, 0.259] : [-0.044, 0.12],
  trunk: up ? 10.5 : 27,
  near: side(to(0.67, 0.06, -1), to(-0.95, 0.1, 1), -45),
  far: side(to(0.65, 0.06, -1), to(-0.97, 0.1, 1), -45),
})

// Superman: face down, the arms forward; arms, chest and legs lift 2 s
const superman = (up: boolean): Pose => ({
  hip: [-0.25, 0.1],
  trunk: up ? 12 : 0,
  near: side(angles(up ? 14 : 0, up ? 14 : 0), angles(up ? 172 : 180, up ? 172 : 180), 180),
  far: side(angles(up ? 12 : -2, up ? 12 : -2), angles(up ? 174 : 181, up ? 174 : 181), 180),
})

// Squat to the chair: down in 3 s until the seat is brushed, up at once, the arms forward
const chairSquat = (down: boolean): Pose => ({
  hip: down ? [-0.25, 0.53] : [0.05, 0.95],
  trunk: down ? 62 : 90,
  near: side(angles(down ? 5 : -5, down ? 5 : -5), to(0.1, 0.08, 1)),
  far: side(angles(down ? 3 : -7, down ? 3 : -7), to(0.06, 0.08, 1)),
})

// Push-up with the hands on the chair's seat (its front toward the figure)
const INCLINE_ANKLE: Vec = [-1, 0.08]
const inclinePlank = (
  angle: number,
  near: Limb,
  far: Limb,
  nearFoot = -40,
  farFoot = -40
): Pose => ({
  hip: add(INCLINE_ANKLE, scale(dir(angle), BODY.thigh + BODY.shin)),
  trunk: angle,
  near: side(to(0.62, 0.47, -1), near, nearFoot),
  far: side(to(0.6, 0.47, -1), far, farFoot),
})
const STRAIGHT_BACK = to(-1, 0.08, 1)
const STRAIGHT_BACK_FAR = to(-1.02, 0.08, 1)

// Reverse lunge: a long step back, the back knee brushes the floor, back up on the front heel
const reverseLunge = (back: 'near' | 'far' | null): Pose => {
  const stays = to(0.05, 0.08, 1)
  const goes = to(-0.62, 0.12, 1)
  return {
    hip: back === null ? [0, 0.95] : [-0.2, 0.52],
    trunk: back === null ? 90 : 86,
    near: side(
      HANG,
      back === 'near' ? goes : back === null ? to(0.03, 0.08, 1) : stays,
      back === 'near' ? -40 : 0
    ),
    far: side(
      HANG,
      back === 'far' ? goes : back === null ? to(-0.03, 0.08, 1) : stays,
      back === 'far' ? -40 : 0
    ),
  }
}

// Pike push-up: hips high, the head goes down between the hands
const pike = (down: boolean): Pose => ({
  hip: down ? [-0.08, 0.86] : [-0.12, 0.92],
  trunk: down ? -58 : -42,
  near: side(to(0.35, 0.03, -1), to(-0.5, 0.1, 1), -30),
  far: side(to(0.33, 0.03, -1), to(-0.52, 0.1, 1), -30),
})

// Hollow hold: on the back, the lower back pressed down, legs and shoulders off the floor
const hollow = (held: boolean): Pose => ({
  hip: [0.1, 0.1],
  trunk: held ? 165 : 180,
  near: side(
    angles(held ? 170 : 180, held ? 170 : 180),
    angles(held ? 15 : 0, held ? 15 : 0),
    held ? 15 : 90
  ),
  far: side(
    angles(held ? 168 : 178, held ? 168 : 178),
    angles(held ? 13 : -1, held ? 13 : -1),
    held ? 13 : 90
  ),
})

// Side lunge, seen from the front: from a wide stance, one knee bends out, the other leg straight
const sideLunge = (to_: 'near' | 'far' | null): Pose => {
  if (to_ === null) {
    return {
      hip: [0, 0.94],
      trunk: 90,
      near: side(to(-0.2, 0.9, -1), to(-0.35, 0.08, -1), NO_FOOT),
      far: side(to(0.2, 0.9, 1), to(0.35, 0.08, 1), NO_FOOT),
    }
  }
  const sign = to_ === 'near' ? -1 : 1
  return {
    hip: [sign * 0.3, 0.68],
    trunk: 90,
    near: side(
      to(sign * 0.3 - 0.2, 0.66, -1),
      to_ === 'near' ? to(-0.62, 0.08, -1) : to(-0.42, 0.08, -1),
      NO_FOOT
    ),
    far: side(
      to(sign * 0.3 + 0.2, 0.66, 1),
      to_ === 'far' ? to(0.62, 0.08, 1) : to(0.42, 0.08, 1),
      NO_FOOT
    ),
  }
}

// Half-kneeling hip flexor stretch, a hand on the chair: the hips slide forward, buttock squeezed
const psoas = (stretched: boolean): Pose => ({
  hip: stretched ? [0.1, 0.47] : [-0.06, 0.5],
  trunk: 92,
  near: side(HANG, to(-0.6, 0.08, 1), 180),
  far: side(to(0.62, 0.9, 1), to(0.45, 0.08, 1)),
})

// Push-ups against the wall
const WALL_ANKLE: Vec = [-0.4, 0.08]
const wallPush = (angle: number): Pose => ({
  hip: add(WALL_ANKLE, scale(dir(angle), BODY.thigh + BODY.shin)),
  trunk: angle,
  near: side(to(0.6, 1.3, -1), to(WALL_ANKLE[0], WALL_ANKLE[1], 1), -20),
  far: side(to(0.6, 1.26, -1), to(WALL_ANKLE[0] - 0.02, WALL_ANKLE[1], 1), -20),
})

// Ankle circles, sitting on the chair: the lifted foot points, turns, flexes
const ankleCircle = (foot: number): Pose => ({
  hip: [-0.15, 0.52],
  trunk: 92,
  near: side(to(-0.03, 0.47, -1), to(0.52, 0.32, 1), foot),
  far: side(to(-0.05, 0.47, -1), to(0.25, 0.08, 1)),
})

// Knee to the wall: the front knee goes over the toes to touch it, the heel stays down
const kneeWall = (forward: boolean): Pose => ({
  hip: forward ? [0.2, 0.8] : [0.05, 0.92],
  trunk: forward ? 84 : 88,
  near: side(to(0.6, 1.25, -1), to(0.42, 0.08, 1)),
  far: side(to(0.6, 1.2, -1), to(-0.3, 0.08, 1), forward ? -25 : 0),
})

const loop = (...poses: ReadonlyArray<readonly [number, Pose]>) =>
  poses.map(([at, pose]) => ({ at, pose }))

export const MOVES = {
  dead_bug: {
    view: 'side',
    props: [],
    keys: [
      { at: 0, pose: DEAD_BUG_TABLE },
      { at: 2, pose: deadBugOut('near') },
      { at: 3, pose: deadBugOut('near') },
      { at: 5, pose: DEAD_BUG_TABLE },
      { at: 7, pose: deadBugOut('far') },
      { at: 8, pose: deadBugOut('far') },
      { at: 10, pose: DEAD_BUG_TABLE },
    ],
  },
  nordic_curl: {
    view: 'side',
    props: [{ kind: 'pad', at: [-0.4, 0.13] }],
    keys: [
      { at: 0, pose: nordic(90, 'chest') },
      { at: 4.5, pose: nordic(32, 'chest') },
      { at: 5.2, pose: nordic(24, 'floor') },
      { at: 6.4, pose: nordic(60, 'chest') },
      { at: 7.4, pose: nordic(90, 'chest') },
    ],
  },
  pallof_press: {
    view: 'side',
    props: [{ kind: 'cable', from: [-0.7, 1.16] }],
    keys: [
      { at: 0, pose: pallof(0) },
      { at: 1, pose: pallof(0.42) },
      { at: 3, pose: pallof(0.42) },
      { at: 4, pose: pallof(0) },
    ],
  },
  step_down: {
    view: 'side',
    props: [{ kind: 'step', from: -0.4, to: 0.1, height: 0.2 }],
    keys: [
      { at: 0, pose: stepDown(false) },
      { at: 4, pose: stepDown(true) },
      { at: 5, pose: stepDown(false) },
      { at: 5.6, pose: stepDown(false) },
    ],
  },
  single_leg_sit: {
    view: 'side',
    props: [chairBehind(-0.1)],
    keys: [
      {
        at: 0,
        pose: standing(0.12, {
          hip: [0.1, 0.95],
          near: { arm: to(0.3, 0.98, -1), leg: to(0.12, 0.08, 1) },
          far: { arm: to(0.28, 0.96, -1), leg: to(0.42, 0.36, 1), foot: 10 },
        }),
      },
      { at: 4, pose: SIT },
      { at: 4.6, pose: { ...SIT, far: { ...SIT.far, leg: to(0.08, 0.08, 1), foot: 0 } } },
      {
        at: 5.8,
        pose: standing(0.1, { far: { leg: to(0.08, 0.08, 1) }, near: { leg: to(0.12, 0.08, 1) } }),
      },
      {
        at: 6.6,
        pose: standing(0.12, {
          hip: [0.1, 0.95],
          near: { arm: to(0.3, 0.98, -1), leg: to(0.12, 0.08, 1) },
          far: { arm: to(0.28, 0.96, -1), leg: to(0.42, 0.36, 1), foot: 10 },
        }),
      },
    ],
  },
  chair_dips: {
    view: 'side',
    props: [chairBehind(-0.2)],
    keys: [
      { at: 0, pose: dip(false) },
      { at: 2, pose: dip(true) },
      { at: 3, pose: dip(false) },
      { at: 3.5, pose: dip(false) },
    ],
  },
  prone_ytw: {
    view: 'above',
    props: [],
    keys: [
      { at: 0, pose: PRONE },
      { at: 1, pose: ytw('Y') },
      { at: 3, pose: ytw('Y') },
      { at: 4, pose: ytw('T') },
      { at: 6, pose: ytw('T') },
      { at: 7, pose: ytw('W') },
      { at: 9, pose: ytw('W') },
      { at: 10, pose: PRONE },
    ],
  },
  quad_stretch: {
    view: 'side',
    props: [chairToHold(0.24)],
    keys: [
      { at: 0, pose: quad(false) },
      { at: 1.5, pose: quad(true) },
      { at: 6, pose: quad(true) },
      { at: 7.5, pose: quad(false) },
    ],
  },
  leg_swings: {
    view: 'side',
    props: [chairToHold(0.24)],
    keys: [
      { at: 0, pose: swing(-125) },
      { at: 0.9, pose: swing(-45) },
      { at: 1.8, pose: swing(-125) },
    ],
  },
  calf_wall: {
    view: 'side',
    props: [{ kind: 'wall', x: 0.62 }],
    keys: [
      { at: 0, pose: calfWall(false) },
      { at: 1.5, pose: calfWall(true) },
      { at: 6, pose: calfWall(true) },
      { at: 7.5, pose: calfWall(false) },
    ],
  },
  march: {
    view: 'side',
    props: [],
    keys: [
      { at: 0, pose: march(null) },
      { at: 0.5, pose: march('near') },
      { at: 1, pose: march(null) },
      { at: 1.5, pose: march('far') },
      { at: 2, pose: march(null) },
    ],
  },
  bulgarian_bench: {
    view: 'side',
    props: [box(-1.05, -0.5, 0.45), { kind: 'dumbbells' }],
    keys: loop(
      [0, bulgarian(false, HANG)],
      [3, bulgarian(true, HANG)],
      [6, bulgarian(false, HANG)]
    ),
  },
  bulgarian_chair: {
    view: 'side',
    props: [chairBehind(-0.45)],
    keys: loop(
      [0, bulgarian(false, HANG)],
      [4, bulgarian(true, HANG)],
      [5, bulgarian(true, HANG)],
      [7, bulgarian(false, HANG)]
    ),
  },
  romanian_deadlift: {
    view: 'side',
    props: [{ kind: 'barbell' }],
    keys: loop([0, rdl(false)], [3, rdl(true)], [4, rdl(true)], [5, rdl(false)], [5.6, rdl(false)]),
  },
  single_leg_rdl: {
    view: 'side',
    props: [chairToHold(0.08)],
    keys: loop(
      [0, singleRdl(false)],
      [3, singleRdl(true)],
      [4, singleRdl(true)],
      [5, singleRdl(false)],
      [5.5, singleRdl(false)]
    ),
  },
  calf_step: {
    view: 'side',
    props: [box(-0.02, 0.5, 0.2), { kind: 'dumbbell' }, { kind: 'wall', x: 0.62 }],
    keys: loop([0, calfStep(false)], [3, calfStep(true)], [6, calfStep(false)]),
  },
  calf_single: {
    view: 'side',
    props: [chairToHold(0.26)],
    keys: loop(
      [0, calfFloor(false, false)],
      [2.5, calfFloor(true, false)],
      [3.3, calfFloor(true, false)],
      [5.8, calfFloor(false, false)]
    ),
  },
  calf_bent: {
    view: 'side',
    props: [chairToHold(0.26)],
    keys: loop(
      [0, calfFloor(false, true)],
      [2.5, calfFloor(true, true)],
      [3.3, calfFloor(true, true)],
      [5.8, calfFloor(false, true)]
    ),
  },
  calf_seated: {
    view: 'side',
    props: [box(-0.45, -0.02, 0.45), box(0.38, 0.65, 0.16), { kind: 'knee-pad' }],
    keys: loop([0, calfSeated(false)], [3, calfSeated(true)], [6, calfSeated(false)]),
  },
  calf_double: {
    view: 'side',
    props: [],
    keys: loop([0, calfDouble(false)], [1, calfDouble(true)], [2, calfDouble(false)]),
  },
  side_plank_abduction: {
    view: 'front',
    props: [],
    keys: loop(
      [0, sidePlank('up', 'stacked')],
      [2, sidePlank('up', 'lifted')],
      [3, sidePlank('up', 'lifted')],
      [5, sidePlank('up', 'stacked')]
    ),
  },
  side_plank: {
    view: 'front',
    props: [],
    keys: loop(
      [0, sidePlank('down', 'stacked')],
      [1.5, sidePlank('up', 'stacked')],
      [5, sidePlank('up', 'stacked')],
      [6.5, sidePlank('down', 'stacked')]
    ),
  },
  copenhagen: {
    view: 'front',
    props: [box(-0.98, -0.48, 0.45)],
    keys: loop(
      [0, copenhagen(false)],
      [1.5, copenhagen(true)],
      [5, copenhagen(true)],
      [6.5, copenhagen(false)]
    ),
  },
  bridge_chair: {
    view: 'side',
    props: [{ kind: 'chair', back: 1, seat: -1 }],
    keys: loop(
      [0, bridgeChair(false, HEEL_NEAR, angles(62, 62), 150)],
      [2, bridgeChair(true, HEEL_NEAR, angles(30, 30), 120)],
      [4, bridgeChair(true, HEEL_NEAR, angles(30, 30), 120)],
      [6, bridgeChair(false, HEEL_NEAR, angles(62, 62), 150)]
    ),
  },
  hamstring_bridge: {
    view: 'side',
    props: [{ kind: 'chair', back: 1, seat: -1 }],
    keys: loop(
      [0, bridgeChair(false, HEEL_NEAR, HEEL_FAR)],
      [1.2, bridgeChair(true, HEEL_NEAR, HEEL_FAR)],
      [1.8, bridgeChair(true, HEEL_NEAR, angles(50, 50), 140)],
      [5.8, bridgeChair(false, HEEL_NEAR, angles(62, 62), 150)],
      [6.6, bridgeChair(false, HEEL_NEAR, HEEL_FAR)]
    ),
  },
  shoulder_taps: {
    view: 'side',
    props: [],
    keys: loop(
      [0, highPlank(null)],
      [0.6, highPlank('near')],
      [1.2, highPlank(null)],
      [1.8, highPlank('far')],
      [2.4, highPlank(null)]
    ),
  },
  pogo_hops: {
    view: 'side',
    props: [],
    keys: loop([0, pogo(false)], [0.18, pogo(true)], [0.36, pogo(false)]),
  },
  chair_step_up: {
    view: 'side',
    props: [{ kind: 'chair', back: 0.64, seat: -1 }],
    keys: loop(
      [0, stepUp(false)],
      [1, stepUp(true)],
      [1.4, stepUp(true)],
      [4.4, stepUp(false)],
      [4.9, stepUp(false)]
    ),
  },
  wall_sit: {
    view: 'side',
    props: [{ kind: 'wall', x: -0.36 }],
    keys: loop([0, wallSit(false)], [2, wallSit(true)], [6.5, wallSit(true)], [8, wallSit(false)]),
  },
  forearm_plank: {
    view: 'side',
    props: [],
    keys: loop(
      [0, forearmPlank(false)],
      [1.5, forearmPlank(true)],
      [6, forearmPlank(true)],
      [7.5, forearmPlank(false)]
    ),
  },
  superman: {
    view: 'side',
    props: [],
    keys: loop(
      [0, superman(false)],
      [1, superman(true)],
      [3, superman(true)],
      [4, superman(false)]
    ),
  },
  chair_squat: {
    view: 'side',
    props: [chairBehind(-0.12)],
    keys: loop(
      [0, chairSquat(false)],
      [3, chairSquat(true)],
      [4, chairSquat(false)],
      [4.4, chairSquat(false)]
    ),
  },
  incline_push_up: {
    view: 'side',
    props: [{ kind: 'chair', back: 1, seat: -1 }],
    keys: loop(
      [0, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)],
      [2, inclinePlank(22, STRAIGHT_BACK, STRAIGHT_BACK_FAR)],
      [3, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)],
      [3.4, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)]
    ),
  },
  incline_mountain_climber: {
    view: 'side',
    props: [{ kind: 'chair', back: 1, seat: -1 }],
    keys: loop(
      [0, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)],
      [0.35, inclinePlank(30, to(-0.2, 0.18, 1), STRAIGHT_BACK_FAR, -20)],
      [0.7, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)],
      [1.05, inclinePlank(30, STRAIGHT_BACK, to(-0.22, 0.18, 1), -40, -20)],
      [1.4, inclinePlank(30, STRAIGHT_BACK, STRAIGHT_BACK_FAR)]
    ),
  },
  reverse_lunge: {
    view: 'side',
    props: [],
    keys: loop(
      [0, reverseLunge(null)],
      [2, reverseLunge('near')],
      [3, reverseLunge(null)],
      [5, reverseLunge('far')],
      [6, reverseLunge(null)]
    ),
  },
  pike_push_up: {
    view: 'side',
    props: [],
    keys: loop([0, pike(false)], [2, pike(true)], [3, pike(false)], [3.4, pike(false)]),
  },
  hollow_hold: {
    view: 'side',
    props: [],
    keys: loop([0, hollow(false)], [1.5, hollow(true)], [6, hollow(true)], [7.5, hollow(false)]),
  },
  side_lunge: {
    view: 'front',
    props: [],
    keys: loop(
      [0, sideLunge(null)],
      [2, sideLunge('near')],
      [3, sideLunge(null)],
      [5, sideLunge('far')],
      [6, sideLunge(null)]
    ),
  },
  psoas_kneeling: {
    view: 'side',
    props: [chairToHold(0.62)],
    keys: loop([0, psoas(false)], [2, psoas(true)], [6, psoas(true)], [7.5, psoas(false)]),
  },
  wall_push_up: {
    view: 'side',
    props: [{ kind: 'wall', x: 0.62 }],
    keys: loop([0, wallPush(70)], [1.2, wallPush(63)], [2.2, wallPush(70)]),
  },
  ankle_circles: {
    view: 'side',
    props: [chairBehind(0.05)],
    keys: loop(
      [0, ankleCircle(10)],
      [0.6, ankleCircle(60)],
      [1.2, ankleCircle(10)],
      [1.8, ankleCircle(-40)],
      [2.4, ankleCircle(10)]
    ),
  },
  knee_to_wall: {
    view: 'side',
    props: [{ kind: 'wall', x: 0.62 }],
    keys: loop(
      [0, kneeWall(false)],
      [1.5, kneeWall(true)],
      [2.5, kneeWall(true)],
      [4, kneeWall(false)]
    ),
  },
} as const satisfies Record<string, Move>

export type MoveId = keyof typeof MOVES
export const isMove = (id: string): id is MoveId => Object.hasOwn(MOVES, id)
