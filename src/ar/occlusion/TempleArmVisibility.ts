import * as THREE from 'three'
import { EAR } from './HeadProxy'
import { MIRRORED_CANONICAL_VERTICES } from './canonicalFaceModel'

/**
 * Temple-arm fitting and visibility: makes the arms run along the side of the
 * head and stay visible all the way back to the ear.
 *
 * All geometry here is in face-local space: the app's mirrored canonical face
 * space in centimetres (+X screen-right, +Y up, +Z toward the camera), placed
 * by the same smoothed pose as the glasses, so it scales with the user's head.
 *
 * WHY THE ARMS WERE CUT OFF
 * -------------------------
 * 1. Width. The catalog frames are fitted to the face by their front, which
 *    leaves the arms at |x| ~ 6.3 cm. The real head is wider than that where
 *    the arms run: the canonical face surface is 7.2 cm out at the temple and
 *    7.7 cm at the ear front. So the arms ran 1–1.5 cm INSIDE the face and
 *    head occluders, and the depth test cut them off just past the hinge.
 * 2. Length. With the frame sitting correctly off the face, short asset arms
 *    end before the ear instead of tucking behind it.
 *
 * WHAT THIS DOES (like temple fitting in commercial try-on)
 * ----------------------------------------------------------
 * Fit (vertex shader): behind the hinge, each arm is splayed outward so it
 * lies just outside the head surface, reaching the head's width by the ear,
 * and lengthened (never shortened) so its tip ends behind the ear. The frame
 * front is untouched, and nothing is narrowed or shortened.
 *
 * Visibility (fragment shader): a near-side arm fragment in front of the ear,
 * seen from outside the arm's own plane ((camera.x - p.x) * sign(p.x) > 0),
 * cannot be covered by anything on a real head: every point on its view ray
 * is at least as far out as the arm, and in front of the ear nothing on the
 * head is that wide. Any occlusion there is a proxy-shape error, so the
 * fragment is depth-tested a little closer to the camera. The far-side arm
 * (camera inside its plane) and everything behind the ear front keep the
 * normal depth test, so the head still hides the far arm and the ear still
 * hides the arm where it tucks behind it. Near the switching point the arm is
 * seen edge-on and covers no pixels, so the switch is invisible.
 */

export interface ArmGeometry {
  /** Face-local z of the hinge (arms are everything behind this). */
  readonly hingeZ: number
  /** Face-local z of the arm tips (the model's rearmost point). */
  readonly tipZ: number
  /** Half-width of the arms, face-local cm (the model's widest |x|). */
  readonly armHalfWidth: number
}

export interface ArmFit {
  readonly hingeZ: number
  /** hingeZ - tipZ before stretching, cm. */
  readonly armLength: number
  /** Outward splay reached at the tip, cm. */
  readonly spread: number
  /** Length multiplier (>= 1). */
  readonly stretch: number
}

/** Only geometry with |x| above this (face-local cm) is treated as an arm. */
export const ARM_MIN_ABS_X = 5.0

/** Depth of the frame front (from its foremost point back) left untouched, cm. */
export const FRAME_FRONT_DEPTH_CM = 1.2

/** Head half-width where the arms run: the widest upper-face point of the canonical surface. */
export const HEAD_HALF_WIDTH_CM = (() => {
  let max = 0
  for (let i = 0; i < MIRRORED_CANONICAL_VERTICES.length; i += 3) {
    const y = MIRRORED_CANONICAL_VERTICES[i + 1]
    if (y > 0) max = Math.max(max, Math.abs(MIRRORED_CANONICAL_VERTICES[i]))
  }
  return max
})()

/** Arms rest just outside the skin. */
export const ARM_SKIN_CLEARANCE_CM = 0.15

/** Ear front in face-local z: the ear volume's front extent after its tilt. */
export const EAR_FRONT_Z = EAR.center[2] + EAR.radii[2] * Math.cos(EAR.tiltX)

/** Where arm tips should end: behind the ear root. */
export const ARM_TARGET_TIP_Z = EAR.center[2] - 0.8 * EAR.radii[2]

const MAX_SPREAD_CM = 2.0
const MAX_STRETCH = 1.5

/** Depth-test pull for near-side arm fragments in front of the ear, cm. */
export const ARM_PULL_CM = 2.5

export function computeArmFit(geometry: ArmGeometry): ArmFit | null {
  const armLength = geometry.hingeZ - geometry.tipZ
  if (!(armLength > 0.5) || !(geometry.armHalfWidth > ARM_MIN_ABS_X)) return null

  const targetHalfWidth = HEAD_HALF_WIDTH_CM + ARM_SKIN_CLEARANCE_CM
  const spread = Math.min(MAX_SPREAD_CM, Math.max(0, targetHalfWidth - geometry.armHalfWidth))
  const targetLength = geometry.hingeZ - ARM_TARGET_TIP_Z
  const stretch = Math.min(MAX_STRETCH, Math.max(1, targetLength / armLength))
  return { hingeZ: geometry.hingeZ, armLength, spread, stretch }
}

/** JS twin of the vertex-shader fit (tested). Returns the fitted face-local point. */
export function fitArmPoint(
  point: { x: number; y: number; z: number },
  fit: ArmFit,
): { x: number; y: number; z: number } {
  if (Math.abs(point.x) <= ARM_MIN_ABS_X || point.z >= fit.hingeZ) return { ...point }
  const side = point.x >= 0 ? 1 : -1
  const behind = fit.hingeZ - point.z
  const u = Math.min(1, Math.max(0, behind / fit.armLength))
  const ease = 1 - (1 - u) * (1 - u)
  return {
    x: point.x + side * fit.spread * ease,
    y: point.y,
    z: point.z - behind * (fit.stretch - 1),
  }
}

/** JS twin of the fragment-shader visibility rule (tested). Inputs are face-local. */
export function isUnoccludableArmFragment(
  point: { x: number; y: number; z: number },
  camera: { x: number; y: number; z: number },
  hingeZ: number,
): boolean {
  const side = point.x >= 0 ? 1 : -1
  return (
    Math.abs(point.x) > ARM_MIN_ABS_X &&
    point.z > EAR_FRONT_Z &&
    point.z < hingeZ &&
    (camera.x - point.x) * side > 0
  )
}

const VERTEX_DECLARATIONS = /* glsl */ `
uniform float uArmEnabled;
uniform mat4 uArmViewToFace;
uniform mat4 uArmFaceToView;
uniform vec4 uArmFit; // x: hingeZ, y: armLength, z: spread, w: stretch
varying vec3 vArmFace;
varying vec3 vArmView;
`

const VERTEX_BODY = /* glsl */ `
{
  vec3 armFace = (uArmViewToFace * vec4(mvPosition.xyz, 1.0)).xyz;
  if (uArmEnabled > 0.5 && abs(armFace.x) > ${ARM_MIN_ABS_X.toFixed(2)} && armFace.z < uArmFit.x) {
    float armSide = armFace.x >= 0.0 ? 1.0 : -1.0;
    float behind = uArmFit.x - armFace.z;
    float u = clamp(behind / uArmFit.y, 0.0, 1.0);
    float ease = 1.0 - (1.0 - u) * (1.0 - u);
    vec3 delta = vec3(armSide * uArmFit.z * ease, 0.0, -behind * (uArmFit.w - 1.0));
    mvPosition.xyz += mat3(uArmFaceToView) * delta;
    gl_Position = projectionMatrix * mvPosition;
    armFace += delta;
  }
  vArmFace = armFace;
  vArmView = mvPosition.xyz;
}
`

const FRAGMENT_DECLARATIONS = /* glsl */ `
uniform float uArmEnabled;
uniform vec3 uArmCameraFace;
uniform vec4 uArmFit;
uniform float uArmPull;
uniform mat4 uArmProjection;
varying vec3 vArmFace;
varying vec3 vArmView;
`

const FRAGMENT_TAIL = /* glsl */ `
{
  float armDepth = gl_FragCoord.z;
  if (uArmEnabled > 0.5) {
    float armSide = vArmFace.x >= 0.0 ? 1.0 : -1.0;
    if (abs(vArmFace.x) > ${ARM_MIN_ABS_X.toFixed(2)} &&
        vArmFace.z > ${EAR_FRONT_Z.toFixed(4)} &&
        vArmFace.z < uArmFit.x &&
        (uArmCameraFace.x - vArmFace.x) * armSide > 0.0) {
      float viewDistance = length(vArmView);
      vec3 pulled = vArmView * max(0.05, 1.0 - uArmPull / max(viewDistance, 1e-4));
      vec4 pulledClip = uArmProjection * vec4(pulled, 1.0);
      armDepth = clamp((pulledClip.z / pulledClip.w) * 0.5 + 0.5, 0.0, 1.0);
    }
  }
  gl_FragDepth = armDepth;
}
`

const VERTEX_ANCHOR = '#include <project_vertex>'
const FRAGMENT_ANCHOR = '#include <dithering_fragment>'
const MAIN_ANCHOR = 'void main() {'
const PROGRAM_KEY = '|templearm2'

export class TempleArmVisibility {
  readonly uniforms: Record<string, THREE.IUniform>
  private readonly patched = new WeakSet<THREE.Material>()
  private warned = false
  private readonly faceMatrix = new THREE.Matrix4()
  private readonly worldToFace = new THREE.Matrix4()
  private readonly tmpScale = new THREE.Vector3()
  private readonly tmpBox = new THREE.Box3()
  private readonly tmpCorner = new THREE.Vector3()
  private lastFit: ArmFit | null = null

  constructor() {
    this.uniforms = {
      uArmEnabled: { value: 0 },
      uArmViewToFace: { value: new THREE.Matrix4() },
      uArmFaceToView: { value: new THREE.Matrix4() },
      uArmFit: { value: new THREE.Vector4(0, 1, 0, 1) },
      uArmCameraFace: { value: new THREE.Vector3() },
      uArmPull: { value: ARM_PULL_CM },
      uArmProjection: { value: new THREE.Matrix4() },
    }
  }

  getFit(): ArmFit | null {
    return this.lastFit
  }

  /** Patch every material under `root` (idempotent). */
  attach(root: THREE.Object3D): void {
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of materials) this.patchMaterial(material as THREE.Material)
    })
  }

  disable(): void {
    this.uniforms.uArmEnabled.value = 0
    this.lastFit = null
  }

  /**
   * Per render frame, after the glasses are placed. The face position,
   * rotation and scale are the smoothed pose (world) that also places the
   * glasses.
   */
  update(
    camera: THREE.PerspectiveCamera,
    facePosition: THREE.Vector3,
    faceRotation: THREE.Quaternion,
    faceScale: number,
    model: THREE.Object3D,
  ): void {
    this.faceMatrix.compose(facePosition, faceRotation, this.tmpScale.setScalar(faceScale))
    this.worldToFace.copy(this.faceMatrix).invert()

    camera.updateMatrixWorld()
    const viewToFace = this.uniforms.uArmViewToFace.value as THREE.Matrix4
    viewToFace.multiplyMatrices(this.worldToFace, camera.matrixWorld)
    ;(this.uniforms.uArmFaceToView.value as THREE.Matrix4).copy(viewToFace).invert()
    ;(this.uniforms.uArmCameraFace.value as THREE.Vector3)
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.worldToFace)
    ;(this.uniforms.uArmProjection.value as THREE.Matrix4).copy(camera.projectionMatrix)
    this.uniforms.uArmPull.value = ARM_PULL_CM * faceScale

    // The model's undeformed extent in face-local space (bounding-box corners).
    model.updateMatrixWorld()
    this.tmpBox.makeEmpty()
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.geometry || !object.visible) return
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox()
      const box = object.geometry.boundingBox
      if (!box) return
      for (let i = 0; i < 8; i += 1) {
        this.tmpCorner.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        )
        this.tmpCorner.applyMatrix4(object.matrixWorld).applyMatrix4(this.worldToFace)
        this.tmpBox.expandByPoint(this.tmpCorner)
      }
    })

    const fit = this.tmpBox.isEmpty()
      ? null
      : computeArmFit({
          hingeZ: this.tmpBox.max.z - FRAME_FRONT_DEPTH_CM,
          tipZ: this.tmpBox.min.z,
          armHalfWidth: Math.max(-this.tmpBox.min.x, this.tmpBox.max.x),
        })

    if (!fit) {
      this.disable()
      return
    }

    this.lastFit = fit
    ;(this.uniforms.uArmFit.value as THREE.Vector4).set(fit.hingeZ, fit.armLength, fit.spread, fit.stretch)
    this.uniforms.uArmEnabled.value = 1
  }

  private patchMaterial(material: THREE.Material): void {
    if (this.patched.has(material)) return
    this.patched.add(material)

    const previousHook = material.onBeforeCompile
    const previousKey = material.customProgramCacheKey.bind(material)

    material.onBeforeCompile = (shader, renderer) => {
      previousHook.call(material, shader, renderer)
      this.inject(shader)
    }
    material.customProgramCacheKey = () => previousKey() + PROGRAM_KEY
    material.needsUpdate = true
  }

  private inject(shader: THREE.WebGLProgramParametersWithUniforms): void {
    const { vertexShader, fragmentShader } = shader
    if (
      !vertexShader.includes(VERTEX_ANCHOR) ||
      !vertexShader.includes(MAIN_ANCHOR) ||
      !fragmentShader.includes(FRAGMENT_ANCHOR) ||
      !fragmentShader.includes(MAIN_ANCHOR)
    ) {
      if (!this.warned) {
        this.warned = true
        console.warn('[TempleArmVisibility] A material has no expected shader anchors; arm fitting is skipped for it.')
      }
      return
    }

    Object.assign(shader.uniforms, this.uniforms)
    shader.vertexShader = vertexShader
      .replace(MAIN_ANCHOR, `${VERTEX_DECLARATIONS}\n${MAIN_ANCHOR}`)
      .replace(VERTEX_ANCHOR, `${VERTEX_ANCHOR}\n${VERTEX_BODY}`)
    shader.fragmentShader = fragmentShader
      .replace(MAIN_ANCHOR, `${FRAGMENT_DECLARATIONS}\n${MAIN_ANCHOR}`)
      .replace(FRAGMENT_ANCHOR, `${FRAGMENT_ANCHOR}\n${FRAGMENT_TAIL}`)
  }
}
