import * as THREE from 'three'
import type { FacePose } from './FacePose'

/**
 * One Euro filter (Casiez, Roussel & Vogel, CHI 2012).
 *
 * An adaptive low-pass filter whose cutoff frequency rises with the signal's
 * speed: when the head is still the cutoff is low (strong smoothing, no
 * jitter); when the head moves the cutoff climbs so the output follows with
 * almost no lag. This is the filter MediaPipe itself ships for landmark
 * smoothing and the de-facto standard for face/hand AR tracking.
 *
 *   cutoff = minCutoff + beta * |filtered derivative|
 *   alpha  = 1 / (1 + tau / dt),  tau = 1 / (2 * PI * cutoff)
 */
export interface OneEuroParams {
  /** Cutoff (Hz) used when the signal is still. Lower = less jitter at rest. */
  readonly minCutoff: number
  /** How fast the cutoff grows with speed. Higher = less lag during motion. */
  readonly beta: number
  /** Cutoff (Hz) for the derivative estimate. 1 Hz is the paper's default. */
  readonly dCutoff: number
}

export function smoothingAlpha(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz)
  return 1 / (1 + tau / dtSeconds)
}

export class OneEuroFilter {
  private params: OneEuroParams
  private value = 0
  private derivative = 0
  private initialized = false

  constructor(params: OneEuroParams) {
    this.params = validateParams(params)
  }

  setParams(params: OneEuroParams): void {
    this.params = validateParams(params)
  }

  reset(): void {
    this.initialized = false
    this.value = 0
    this.derivative = 0
  }

  filter(raw: number, dtSeconds: number): number {
    if (!this.initialized || !(dtSeconds > 0)) {
      if (!this.initialized) {
        this.value = raw
        this.derivative = 0
        this.initialized = true
      }
      return this.value
    }

    const rawDerivative = (raw - this.value) / dtSeconds
    this.derivative += smoothingAlpha(this.params.dCutoff, dtSeconds) * (rawDerivative - this.derivative)
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(this.derivative)
    this.value += smoothingAlpha(cutoff, dtSeconds) * (raw - this.value)
    return this.value
  }
}

/**
 * One Euro applied to a rotation. The "speed" is the angular velocity
 * (rad/s) between the last filtered orientation and the new measurement, and
 * the step is a slerp, so the result is always a valid unit quaternion and
 * never suffers from per-component quaternion filtering artefacts.
 */
export class OneEuroQuaternionFilter {
  private params: OneEuroParams
  private readonly value = new THREE.Quaternion()
  private angularSpeed = 0
  private initialized = false

  constructor(params: OneEuroParams) {
    this.params = validateParams(params)
  }

  setParams(params: OneEuroParams): void {
    this.params = validateParams(params)
  }

  reset(): void {
    this.initialized = false
    this.value.identity()
    this.angularSpeed = 0
  }

  filter(raw: THREE.Quaternion, dtSeconds: number): THREE.Quaternion {
    if (!this.initialized || !(dtSeconds > 0)) {
      if (!this.initialized) {
        this.value.copy(raw).normalize()
        this.angularSpeed = 0
        this.initialized = true
      }
      return this.value.clone()
    }

    const rawSpeed = this.value.angleTo(raw) / dtSeconds
    this.angularSpeed += smoothingAlpha(this.params.dCutoff, dtSeconds) * (rawSpeed - this.angularSpeed)
    const cutoff = this.params.minCutoff + this.params.beta * this.angularSpeed
    this.value.slerp(raw, smoothingAlpha(cutoff, dtSeconds)).normalize()
    return this.value.clone()
  }
}

export interface PoseStabilizerParams {
  /** Screen-plane position (x, y) in cm. */
  readonly positionXY: OneEuroParams
  /** Depth (z) in cm. MediaPipe's metric depth is the noisiest axis. */
  readonly positionZ: OneEuroParams
  /** Uniform scale from the transformation matrix (unitless, ~1). */
  readonly scale: OneEuroParams
  /** Orientation (speed measured in rad/s). */
  readonly rotation: OneEuroParams
}

/**
 * Tuned for MediaPipe Face Landmarker's facial transformation matrix at
 * 30–60 fps, in its centimetre-scale metric space. At rest the cutoffs sit
 * around 0.6–1.2 Hz (jitter suppressed); a normal head turn (~2 rad/s, ~30 cm/s)
 * pushes them to 7–10 Hz, which at 30 fps means the output closes >60% of
 * the remaining gap every frame, so the glasses do not visibly trail.
 */
export const DEFAULT_POSE_STABILIZER_PARAMS: PoseStabilizerParams = Object.freeze({
  positionXY: Object.freeze({ minCutoff: 1.2, beta: 0.35, dCutoff: 1.0 }),
  positionZ: Object.freeze({ minCutoff: 0.6, beta: 0.12, dCutoff: 1.0 }),
  scale: Object.freeze({ minCutoff: 0.6, beta: 4.0, dCutoff: 1.0 }),
  rotation: Object.freeze({ minCutoff: 0.7, beta: 3.0, dCutoff: 1.0 }),
})

/** Observations further apart than this restart the filter (tracking gap). */
const MAX_GAP_SECONDS = 0.5

/**
 * Filters each new tracker observation (not each render frame) using the
 * tracker's own frame timestamps, so the result is independent of display
 * refresh rate and identical however often the scene is drawn.
 */
export class PoseStabilizer {
  private readonly x: OneEuroFilter
  private readonly y: OneEuroFilter
  private readonly z: OneEuroFilter
  private readonly scale: OneEuroFilter
  private readonly rotation: OneEuroQuaternionFilter
  private readonly tmpQuaternion = new THREE.Quaternion()
  private lastTimestampMs: number | null = null

  constructor(params: PoseStabilizerParams = DEFAULT_POSE_STABILIZER_PARAMS) {
    this.x = new OneEuroFilter(params.positionXY)
    this.y = new OneEuroFilter(params.positionXY)
    this.z = new OneEuroFilter(params.positionZ)
    this.scale = new OneEuroFilter(params.scale)
    this.rotation = new OneEuroQuaternionFilter(params.rotation)
  }

  setParams(params: PoseStabilizerParams): void {
    this.x.setParams(params.positionXY)
    this.y.setParams(params.positionXY)
    this.z.setParams(params.positionZ)
    this.scale.setParams(params.scale)
    this.rotation.setParams(params.rotation)
  }

  reset(): void {
    this.x.reset()
    this.y.reset()
    this.z.reset()
    this.scale.reset()
    this.rotation.reset()
    this.lastTimestampMs = null
  }

  filter(pose: FacePose): FacePose {
    let dt = 0
    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = pose.timestampMs
    } else {
      dt = (pose.timestampMs - this.lastTimestampMs) / 1000
      if (dt > MAX_GAP_SECONDS) {
        // Tracking gap: start fresh from this observation.
        this.reset()
        this.lastTimestampMs = pose.timestampMs
        dt = 0
      } else if (dt > 0) {
        this.lastTimestampMs = pose.timestampMs
      } else {
        // Repeated or out-of-order timestamp: hold the last output.
        dt = 0
      }
    }

    this.tmpQuaternion.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w).normalize()
    const rotation = this.rotation.filter(this.tmpQuaternion, dt)

    return {
      position: {
        x: this.x.filter(pose.position.x, dt),
        y: this.y.filter(pose.position.y, dt),
        z: this.z.filter(pose.position.z, dt),
      },
      rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
      scale: this.scale.filter(pose.scale, dt),
      trackingState: pose.trackingState,
      timestampMs: pose.timestampMs,
    }
  }
}

function validateParams(params: OneEuroParams): OneEuroParams {
  if (!(params.minCutoff > 0) || !(params.dCutoff > 0) || !(params.beta >= 0) ||
      !Number.isFinite(params.minCutoff) || !Number.isFinite(params.dCutoff) || !Number.isFinite(params.beta)) {
    throw new Error('One Euro parameters must be finite, with positive cutoffs and non-negative beta.')
  }
  return { ...params }
}
