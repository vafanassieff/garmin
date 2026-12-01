import {
  Bone,
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShadowMaterial,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'

import { lengthOf, type Move, poseAt, type Prop } from '#src/strength/moves.ts'
import {
  fixedShapes,
  type Joints3,
  joints3,
  movingShapes,
  type Shape3,
  type V3,
  viewOf,
} from '#src/strength/moves3d.ts'

// The drawn moves done by a 3D mannequin in the manner of a coach app's (a smooth grey body, an
// orange shirt, black shorts, dark shoes, on white with its shadow). The body is Quaternius's
// rigged mannequin (CC0, public/models/mannequin.glb, scripts/mannequin.py), its bones turned
// each frame so that its joints land where the drawn move puts them: the trunk rigid, each arm
// and leg solved for its own lengths toward the wrist or the ankle, bending the way the drawing
// bends. One WebGL renderer for every figure on the page, each drawn into its own canvas, the
// ones off screen left alone; a still one drawn once.

const FOV = 30
const MODEL_URL = '/models/mannequin.glb'
// The model (1.83 m) to the drawn body's size: its hip joints at 0.91 m standing
const MODEL_SCALE = 0.976
// The drawn foot is a line 4 cm over the sole; the model's ankle is 10 cm over it
const ANKLE_LIFT = 0.06
// A limb bent less than this (degrees) turns with the trunk; more, the way its middle joint points
const STRAIGHT = 4
const BENT = 16
// The fingers' bend at their three joints (degrees): relaxed, or closed on a handle
const CURL = { relaxed: [18, 28, 18], grip: [70, 90, 60] } as const
const THUMB = { relaxed: 8, grip: 30 } as const

// Its colours (linear, as the shader takes them)
const linear = (hex: number) => {
  const c = new Color(hex)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}
// Which garment covers a point of the body, from where it is in the model's rest pose (metres,
// Y up, +X its left, +Z its front; standing in T, hip joints at 0.93, shoulders at 1.44)
const GARMENTS = `
vec3 garment(vec3 p) {
  float side = abs(p.x);
  if (p.y < 0.026) return ${linear(0xe4e2dc)};
  if (p.y < 0.135) return ${linear(0x2c2d30)};
  bool neck = p.y > 1.465 && length(vec2(p.x, p.z + 0.02)) < 0.078;
  float top = side > 0.1 ? 1.58 : 1.515;
  if (p.y > 0.955 && p.y < top && side < 0.335 && !neck) return ${linear(0xf2772a)};
  if (p.y > 0.7 && p.y < 1.0 && side < 0.3) return ${linear(0x1d1d1f)};
  return ${linear(0x8f9194)};
}
`

const BODY = new MeshStandardMaterial({ roughness: 0.62, metalness: 0 })
BODY.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vRest;\n${GARMENTS}`)
    .replace(
      '#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb = garment(vRest);'
    )
}

// The props the hands hold
const GRIPPED = new Set<Prop['kind']>(['dumbbells', 'dumbbell', 'barbell', 'cable'])

const PROP = new MeshStandardMaterial({ color: 0xd9d6d0, roughness: 0.85 })
const PAD = new MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.7 })
const STEEL = new MeshStandardMaterial({ color: 0x5b5e63, roughness: 0.35, metalness: 0.6 })
const CABLE = new MeshStandardMaterial({ color: 0x2f5bd3, roughness: 0.5 })

const Y = new Vector3(0, 1, 0)
const vec = (p: V3) => new Vector3(p[0], p[1], p[2])

// A bar from `a` to `b`, along its Y axis
const between = (mesh: Mesh, a: Vector3, b: Vector3) => {
  mesh.position.copy(a).lerp(b, 0.5)
  const direction = b.clone().sub(a)
  if (direction.lengthSq() > 1e-9) mesh.quaternion.setFromUnitVectors(Y, direction.normalize())
}

// --- The rig

// The rotation whose Y axis is `y` and whose X axis is as close to `x` as it can be
const basis = (y: Vector3, x: Vector3) => {
  const yy = y.clone().normalize()
  let xx = x.clone().sub(yy.clone().multiplyScalar(x.dot(yy)))
  if (xx.lengthSq() < 1e-8) {
    const other = Math.abs(yy.y) < 0.9 ? Y : new Vector3(1, 0, 0)
    xx = other.clone().sub(yy.clone().multiplyScalar(other.dot(yy)))
  }
  xx.normalize()
  const zz = new Vector3().crossVectors(xx, yy)
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(xx, yy, zz))
}
// The turn taking the pair (y0, x0) onto (y, x)
const turn = (y: Vector3, x: Vector3, y0: Vector3, x0: Vector3) =>
  basis(y, x).multiply(basis(y0, x0).invert())

// The part of `v` across `axis`
const across = (v: Vector3, axis: Vector3) => {
  const a = axis.clone().normalize()
  return v.clone().sub(a.multiplyScalar(v.dot(a)))
}
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
const degrees = (a: Vector3, b: Vector3) => (a.angleTo(b) * 180) / Math.PI

interface Rest {
  readonly bone: Object3D
  readonly position: Vector3
  readonly quaternion: Quaternion
  readonly worldPosition: Vector3
  readonly worldQuaternion: Quaternion
}

type Side = 'L' | 'R'

// The model, loaded once for the page
let template: Object3D | null = null
let loading: Promise<void> | null = null

export class Rig {
  readonly root = new Group()
  private readonly rest = new Map<string, Rest>()
  // In the rest pose: from the hip joints' middle up to the shoulders' middle, and the left
  private readonly spine0: Vector3
  private readonly hipMiddle0: Vector3
  // Each finger bone's rest rotation bent relaxed, and closed
  private readonly curls = new Map<string, { relaxed: Quaternion; grip: Quaternion }>()

  constructor(model: Object3D) {
    const body = cloneSkinned(model)
    this.root.scale.setScalar(MODEL_SCALE)
    this.root.add(body)
    body.traverse((object) => {
      if (object instanceof SkinnedMesh) {
        object.material = BODY
        object.castShadow = true
        // Its bounds are the rest pose's: a lying or kneeling body would be culled
        object.frustumCulled = false
      }
    })
    this.root.updateMatrixWorld(true)
    body.traverse((object) => {
      if (!(object instanceof Bone)) return
      this.rest.set(object.name, {
        bone: object,
        position: object.position.clone(),
        quaternion: object.quaternion.clone(),
        worldPosition: object.getWorldPosition(new Vector3()),
        worldQuaternion: object.getWorldQuaternion(new Quaternion()),
      })
    })
    this.bendFingers()
    const at = (name: string) => this.restOf(name).worldPosition
    this.hipMiddle0 = at('thigh_L').clone().lerp(at('thigh_R'), 0.5)
    const shoulders0 = at('upper_arm_L').clone().lerp(at('upper_arm_R'), 0.5)
    this.spine0 = shoulders0.sub(this.hipMiddle0).normalize()
  }

  // A finger bends toward the palm (down in the rest pose), about the axis across its length
  private bendFingers() {
    const palm = new Vector3(0, -1, 0)
    for (const rest of this.rest.values()) {
      const match = /^(f_[a-z]+|thumb)_0([123])_([LR])$/u.exec(rest.bone.name)
      if (match === null) continue
      const [, finger = '', digit = '1', side = 'L'] = match
      const step = Number(digit)
      const next = this.rest.get(`${finger}_0${step + 1}_${side}`)
      const previous = this.rest.get(`${finger}_0${step - 1}_${side}`)
      const along =
        next === undefined
          ? previous === undefined
            ? null
            : rest.worldPosition.clone().sub(previous.worldPosition)
          : next.worldPosition.clone().sub(rest.worldPosition)
      if (along === null) continue
      const axis = new Vector3()
        .crossVectors(along.normalize(), palm)
        .normalize()
        .applyQuaternion(rest.worldQuaternion.clone().invert())
      const bent = (angle: number) =>
        rest.quaternion
          .clone()
          .multiply(new Quaternion().setFromAxisAngle(axis, (angle * Math.PI) / 180))
      const thumb = finger === 'thumb'
      this.curls.set(rest.bone.name, {
        relaxed: bent(thumb ? THUMB.relaxed : (CURL.relaxed[step - 1] ?? 0)),
        grip: bent(thumb ? THUMB.grip : (CURL.grip[step - 1] ?? 0)),
      })
    }
  }

  // One hand's fingers straight (a palm flat on the floor)
  private straighten(side: Side) {
    for (const [name, rest] of this.rest) {
      if (this.curls.has(name) && name.endsWith(`_${side}`))
        rest.bone.quaternion.copy(rest.quaternion)
    }
  }

  private restOf(name: string) {
    const rest = this.rest.get(name)
    if (rest === undefined) throw new Error(`mannequin: no bone ${name}`)
    return rest
  }

  // A bone turned to a rotation in the world
  private setWorld(name: string, rotation: Quaternion) {
    const { bone } = this.restOf(name)
    const parent = bone.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion()
    bone.quaternion.copy(parent.invert().multiply(rotation))
    bone.updateMatrixWorld(true)
  }

  // A bone of a limb along `direction`, its rest `pole0` side turned to `pole`
  private aim(name: string, direction: Vector3, pole: Vector3, pole0: Vector3, child: string) {
    const rest = this.restOf(name)
    const y0 = this.restOf(child).worldPosition.clone().sub(rest.worldPosition)
    this.setWorld(name, turn(direction, pole, y0, pole0).multiply(rest.worldQuaternion))
  }

  private length(from: string, to: string) {
    return this.restOf(from).worldPosition.distanceTo(this.restOf(to).worldPosition)
  }

  pose(j: Joints3, view: Move['view'], grip: boolean) {
    for (const [name, rest] of this.rest) {
      rest.bone.position.copy(rest.position)
      const curl = this.curls.get(name)
      rest.bone.quaternion.copy(
        curl === undefined ? rest.quaternion : grip ? curl.grip : curl.relaxed
      )
    }
    this.root.updateMatrixWorld(true)

    // The trunk, rigid: the hips at the drawing's, the spine and the shoulders' line its own
    const hip = vec(j.hip)
    const spine = vec(j.neck).sub(hip).normalize()
    const shoulders = vec(j.shoulders.near).sub(vec(j.shoulders.far))
    // Seen from above the body lies face down
    const facing = new Vector3().crossVectors(spine, shoulders).normalize()
    if (view === 'above') facing.negate()
    const right = new Vector3().crossVectors(facing, spine).normalize()
    const near: Side = shoulders.dot(right) > 0 ? 'R' : 'L'
    const trunk = turn(spine, right.clone().negate(), this.spine0, new Vector3(1, 0, 0))
    const hips = this.restOf('hips')
    this.setWorld('hips', trunk.clone().multiply(hips.worldQuaternion))
    const offset = this.hipMiddle0.clone().sub(hips.worldPosition).applyQuaternion(trunk)
    const parent = hips.bone.parent
    if (parent !== null) hips.bone.position.copy(parent.worldToLocal(hip.clone().sub(offset)))
    hips.bone.updateMatrixWorld(true)

    for (const key of ['near', 'far'] as const) {
      const side: Side = key === 'near' ? near : near === 'R' ? 'L' : 'R'
      this.leg(side, j.legs[key].points.map(vec), view, facing, trunk)
      this.arm(side, j.arms[key].points.map(vec), facing, trunk)
    }
  }

  // Where a limb's middle joint points: the drawing's when it bends, else turned with the trunk
  private pole(
    points: ReadonlyArray<Vector3 | undefined>,
    reach: Vector3,
    upper: string,
    child: string,
    pole0: Vector3,
    trunk: Quaternion,
    straight?: Vector3
  ) {
    const [root, middle, end] = points
    const rest = this.restOf(upper)
    const y0 = this.restOf(child).worldPosition.clone().sub(rest.worldPosition).normalize()
    const turned = y0.applyQuaternion(trunk)
    const swing = new Quaternion().setFromUnitVectors(turned, reach.clone().normalize())
    const fallback = across(
      straight ?? pole0.clone().applyQuaternion(trunk).applyQuaternion(swing),
      reach
    )
    if (root === undefined || middle === undefined || end === undefined) return fallback
    const bend = degrees(middle.clone().sub(root), end.clone().sub(middle))
    const drawn = across(middle.clone().sub(root), end.clone().sub(root))
    if (drawn.lengthSq() < 1e-8) return fallback
    const actual = across(drawn, reach).normalize()
    return fallback
      .normalize()
      .lerp(actual, smooth(STRAIGHT, BENT, bend))
      .normalize()
  }

  // Two bones from `root` toward `target`, the middle joint toward `pole`
  private solve(root: Vector3, target: Vector3, a: number, b: number, pole: Vector3) {
    const toward = target.clone().sub(root)
    const d = Math.min(Math.max(toward.length(), Math.abs(a - b) + 1e-4), a + b - 1e-4)
    toward.normalize()
    const along = (a * a - b * b + d * d) / (2 * d)
    const height = Math.sqrt(Math.max(0, a * a - along * along))
    const out = across(pole, toward).normalize()
    return root.clone().add(toward.multiplyScalar(along)).add(out.multiplyScalar(height))
  }

  private leg(
    side: Side,
    points: ReadonlyArray<Vector3>,
    view: Move['view'],
    facing: Vector3,
    trunk: Quaternion
  ) {
    const [root, knee, ankle, toe] = points
    if (root === undefined || knee === undefined || ankle === undefined) return
    const [thigh, shin, foot] = [`thigh_${side}`, `shin_${side}`, `foot_${side}`]
    // The foot: toward its toe, else at the viewer from the front, else on from the shin
    const level = new Vector3(facing.x, 0, facing.z)
    const footward =
      toe === undefined
        ? view === 'front' && level.lengthSq() > 1e-6
          ? level.normalize()
          : ankle.clone().sub(knee).normalize()
        : toe.clone().sub(ankle).normalize()
    let up = across(knee.clone().sub(ankle), footward)
    if (up.lengthSq() < 1e-6) up = across(facing.clone(), footward)
    up.normalize()
    const target = ankle.clone().add(up.clone().multiplyScalar(ANKLE_LIFT))
    const start = this.restOf(thigh).bone.getWorldPosition(new Vector3())
    const reach = target.clone().sub(start)
    const pole = this.pole(points, reach, thigh, shin, new Vector3(0, 0, 1), trunk)
    const middle = this.solve(
      start,
      target,
      this.length(thigh, shin),
      this.length(shin, foot),
      pole
    )
    const forward0 = new Vector3(0, 0, 1)
    this.aim(thigh, middle.clone().sub(start), pole, forward0, shin)
    this.aim(shin, target.clone().sub(middle), pole, forward0, foot)
    const rest = this.restOf(foot)
    this.setWorld(foot, turn(up, footward, Y, forward0).multiply(rest.worldQuaternion))
  }

  private arm(side: Side, points: ReadonlyArray<Vector3>, facing: Vector3, trunk: Quaternion) {
    const [, , wrist] = points
    if (wrist === undefined) return
    const [upper, fore, hand] = [`upper_arm_${side}`, `forearm_${side}`, `hand_${side}`]
    const start = this.restOf(upper).bone.getWorldPosition(new Vector3())
    const reach = wrist.clone().sub(start)
    // The elbow's point is behind the arm in the rest pose, the palm down
    const back0 = new Vector3(0, 0, -1)
    // An arm lying on the floor lies palm down
    const down = new Vector3(0, -1, 0)
    const along = reach.clone().normalize()
    const lying =
      wrist.y < 0.15 && (points[1]?.y ?? 1) < 0.22
        ? side === 'L'
          ? along.clone().cross(down)
          : down.clone().cross(along)
        : undefined
    const pole = this.pole(points, reach, upper, fore, back0, trunk, lying)
    const elbow = this.solve(start, wrist, this.length(upper, fore), this.length(fore, hand), pole)
    this.aim(upper, elbow.clone().sub(start), pole, back0, fore)
    this.aim(fore, wrist.clone().sub(elbow), pole, back0, hand)
    // A hand at the floor lies flat on it, fingers on from the forearm, palm down
    const forearm = wrist.clone().sub(elbow).normalize()
    if (wrist.y < 0.15 && forearm.y < 0.5) {
      const level = new Vector3(forearm.x, 0, forearm.z)
      const ahead = level.lengthSq() > 0.01 ? level : new Vector3(facing.x, 0, facing.z)
      if (ahead.lengthSq() < 1e-6) return
      const rest = this.restOf(hand)
      this.straighten(side)
      const y0 = new Vector3(side === 'L' ? 1 : -1, 0, 0)
      this.setWorld(
        hand,
        turn(ahead.normalize(), new Vector3(0, -1, 0), y0, new Vector3(0, -1, 0)).multiply(
          rest.worldQuaternion
        )
      )
    }
  }
}

const loadModel = () => {
  loading ??= new GLTFLoader()
    .loadAsync(MODEL_URL)
    .then((gltf) => {
      template = gltf.scene
      for (const figure of figures) figure.drawn = false
      wake()
      return undefined
    })
    .catch((error: unknown) => {
      console.warn('mannequin: not loaded', error)
    })
  return loading
}

const geometryOf = (shape: Shape3): Object3D => {
  switch (shape.kind) {
    case 'box': {
      const size = [0, 1, 2].map((axis) =>
        Math.abs((shape.max[axis] ?? 0) - (shape.min[axis] ?? 0))
      )
      const mesh = new Mesh(
        new BoxGeometry(size[0], size[1], size[2]),
        shape.tone === 'pad' ? PAD : PROP
      )
      mesh.position.set(
        (shape.min[0] + shape.max[0]) / 2,
        (shape.min[1] + shape.max[1]) / 2,
        (shape.min[2] + shape.max[2]) / 2
      )
      mesh.castShadow = true
      mesh.receiveShadow = true
      return mesh
    }
    case 'cylinder':
    case 'cable': {
      const from = vec(shape.from)
      const to = vec(shape.to)
      const radius = shape.kind === 'cable' ? 0.008 : shape.radius
      const mesh = new Mesh(
        new CylinderGeometry(radius, radius, Math.max(0.001, from.distanceTo(to)), 12),
        shape.kind === 'cable' ? CABLE : PROP
      )
      between(mesh, from, to)
      mesh.castShadow = true
      return mesh
    }
    case 'dumbbell': {
      const group = new Group()
      const bar = new Mesh(new CylinderGeometry(0.014, 0.014, 0.3, 10), STEEL)
      bar.rotation.x = Math.PI / 2
      group.add(bar)
      for (const z of [-0.11, 0.11]) {
        const plate = new Mesh(new CylinderGeometry(0.055, 0.055, 0.05, 18), STEEL)
        plate.rotation.x = Math.PI / 2
        plate.position.z = z
        plate.castShadow = true
        group.add(plate)
      }
      group.position.copy(vec(shape.at))
      return group
    }
    case 'barbell': {
      const group = new Group()
      const bar = new Mesh(new CylinderGeometry(0.014, 0.014, 1.7, 10), STEEL)
      bar.rotation.x = Math.PI / 2
      group.add(bar)
      for (const z of [-0.62, 0.62]) {
        const plate = new Mesh(new CylinderGeometry(0.2, 0.2, 0.05, 28), PAD)
        plate.rotation.x = Math.PI / 2
        plate.position.z = z
        plate.castShadow = true
        group.add(plate)
      }
      group.position.copy(vec(shape.at))
      return group
    }
  }
}

// The geometries under an object, freed (the materials are shared, and so is the body's)
const dispose = (root: Object3D) => {
  root.traverse((object) => {
    if (object instanceof Mesh && !(object instanceof SkinnedMesh))
      (object.geometry as BufferGeometry).dispose()
  })
}

// --- One scene per figure, one renderer for all

interface Figure {
  readonly canvas: HTMLCanvasElement
  readonly move: Move
  readonly scene: Scene
  readonly camera: PerspectiveCamera
  // The body, once the model is loaded
  rig: Rig | null
  // Its hands closed on a handle
  readonly grip: boolean
  readonly moving: Group
  readonly still: boolean
  readonly start: number
  visible: boolean
  drawn: boolean
}

const figures = new Set<Figure>()
let renderer: WebGLRenderer | null = null
let frame = 0

const rendererOf = () => {
  if (renderer === null) {
    renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.outputColorSpace = SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    renderer.setClearColor(new Color(0xffffff), 1)
  }
  return renderer
}

const sceneOf = (move: Move) => {
  const scene = new Scene()
  scene.background = new Color(0xffffff)
  scene.add(new HemisphereLight(0xffffff, 0xb8b8b8, 1.6))
  const sun = new DirectionalLight(0xffffff, 1.7)
  sun.position.set(1.5, 4, 2.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.radius = 4
  const area = sun.shadow.camera
  area.left = -2.5
  area.right = 2.5
  area.top = 2.5
  area.bottom = -2.5
  area.near = 0.5
  area.far = 10
  scene.add(sun, sun.target)
  const floor = new Mesh(new PlaneGeometry(12, 12), new ShadowMaterial({ opacity: 0.16 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  for (const shape of fixedShapes(move)) scene.add(geometryOf(shape))
  return scene
}

const draw = (figure: Figure, now: number) => {
  const { canvas } = figure
  const width = Math.max(1, Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio)))
  const height = Math.max(1, Math.round((width * 9) / 16))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  if (figure.rig === null) {
    if (template === null) {
      void loadModel()
      return
    }
    figure.rig = new Rig(template)
    figure.scene.add(figure.rig.root)
  }
  const seconds = figure.still ? lengthOf(figure.move) * 0.45 : (now - figure.start) / 1000
  const j = joints3(poseAt(figure.move, seconds), figure.move.view)
  figure.rig.pose(j, figure.move.view, figure.grip)
  dispose(figure.moving)
  figure.moving.clear()
  for (const shape of movingShapes(figure.move, j)) figure.moving.add(geometryOf(shape))
  const gl = rendererOf()
  gl.setSize(width, height, false)
  gl.render(figure.scene, figure.camera)
  canvas.getContext('2d')?.drawImage(gl.domElement, 0, 0, width, height)
  // A still drawn before its canvas had a width is drawn again
  figure.drawn = canvas.clientWidth > 16
}

const tick = (now: number) => {
  frame = 0
  let moving = false
  for (const figure of figures) {
    if (!figure.visible) continue
    if (figure.still && figure.drawn) continue
    draw(figure, now)
    if (!figure.still) moving = true
  }
  if (moving) frame = requestAnimationFrame(tick)
}

const wake = () => {
  if (frame === 0) frame = requestAnimationFrame(tick)
}

// A figure drawn into a canvas until disposed: moving, or still at the middle of its movement
export const show = (canvas: HTMLCanvasElement, move: Move, still: boolean) => {
  const scene = sceneOf(move)
  const moving = new Group()
  scene.add(moving)
  const view = viewOf(move, FOV)
  const camera = new PerspectiveCamera(FOV, 16 / 9, 0.05, 40)
  camera.position.set(...view.position)
  camera.lookAt(...view.target)
  const figure: Figure = {
    canvas,
    move,
    scene,
    camera,
    rig: null,
    grip: move.props.some((prop) => GRIPPED.has(prop.kind)),
    moving,
    still,
    start: performance.now(),
    visible: false,
    drawn: false,
  }
  figures.add(figure)
  const watch = new IntersectionObserver((entries) => {
    figure.visible = entries.some((entry) => entry.isIntersecting)
    if (figure.visible) wake()
  })
  watch.observe(canvas)
  return () => {
    watch.disconnect()
    figures.delete(figure)
    dispose(scene)
  }
}
