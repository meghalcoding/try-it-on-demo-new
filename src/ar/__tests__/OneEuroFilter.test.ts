import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  DEFAULT_POSE_STABILIZER_PARAMS,
  OneEuroFilter,
  OneEuroQuaternionFilter,
  PoseStabilizer,
  smoothingAlpha,
} from '../OneEuroFilter'
import type { FacePose } from '../FacePose'

const DT = 1 / 30

// Deterministic pseudo-random noise in [-1, 1].
function noise(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return (state / 4294967296) * 2 - 1
  }
}

function pose(x: number, yawRad: number, timestampMs: number, z = -50): FacePose {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad)
  return {
    position: { x, y: 0, z },
    rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
    scale: 1,
    trackingState: 'detected',
    timestampMs,
  }
}

function stdDev(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length)
}

describe('smoothingAlpha', () => {
  it('approaches 1 for high cutoffs and 0 for low cutoffs', () => {
    expect(smoothingAlpha(1000, DT)).toBeGreaterThan(0.99)
    expect(smoothingAlpha(0.01, DT)).toBeLessThan(0.01)
  })
})

describe('OneEuroFilter', () => {
  it('passes the first sample through unchanged', () => {
    const filter = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 })
    expect(filter.filter(5, DT)).toBe(5)
  })

  it('suppresses jitter on a still signal', () => {
    const filter = new OneEuroFilter(DEFAULT_POSE_STABILIZER_PARAMS.positionXY)
    const rand = noise(1)
    const raw: number[] = []
    const out: number[] = []
    for (let i = 0; i < 300; i += 1) {
      const value = rand() * 0.1
      raw.push(value)
      out.push(filter.filter(value, DT))
    }
    expect(stdDev(out.slice(30))).toBeLessThan(stdDev(raw.slice(30)) * 0.4)
  })

  it('lags far less than a fixed low-pass filter during fast motion', () => {
    const adaptive = new OneEuroFilter(DEFAULT_POSE_STABILIZER_PARAMS.positionXY)
    const fixed = new OneEuroFilter({ ...DEFAULT_POSE_STABILIZER_PARAMS.positionXY, beta: 0 })
    const speed = 40 // cm/s, a quick head movement
    let adaptiveOut = 0
    let fixedOut = 0
    let value = 0
    for (let i = 0; i < 30; i += 1) {
      value = i * DT * speed
      adaptiveOut = adaptive.filter(value, DT)
      fixedOut = fixed.filter(value, DT)
    }
    const adaptiveLag = value - adaptiveOut
    const fixedLag = value - fixedOut
    expect(adaptiveLag).toBeLessThan(fixedLag * 0.25)
    // Well under one centimetre behind at 40 cm/s.
    expect(adaptiveLag).toBeLessThan(0.8)
  })
})

describe('OneEuroQuaternionFilter', () => {
  it('keeps unit length and converges to a held orientation', () => {
    const filter = new OneEuroQuaternionFilter(DEFAULT_POSE_STABILIZER_PARAMS.rotation)
    filter.filter(new THREE.Quaternion(), DT)
    const target = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.6)
    let out = new THREE.Quaternion()
    for (let i = 0; i < 60; i += 1) out = filter.filter(target, DT)
    expect(out.length()).toBeCloseTo(1, 6)
    expect(out.angleTo(target)).toBeLessThan(0.01)
  })

  it('follows a fast head turn closely', () => {
    const filter = new OneEuroQuaternionFilter(DEFAULT_POSE_STABILIZER_PARAMS.rotation)
    const axis = new THREE.Vector3(0, 1, 0)
    const speed = 3 // rad/s, a fast head shake
    let out = new THREE.Quaternion()
    let raw = new THREE.Quaternion()
    for (let i = 0; i < 12; i += 1) {
      raw = new THREE.Quaternion().setFromAxisAngle(axis, i * DT * speed)
      out = filter.filter(raw, DT)
    }
    // Less than ~3 degrees behind while turning at 170 deg/s.
    expect(THREE.MathUtils.radToDeg(out.angleTo(raw))).toBeLessThan(3)
  })
})

describe('PoseStabilizer', () => {
  it('reduces rotation and depth jitter while still', () => {
    const stabilizer = new PoseStabilizer()
    const rand = noise(7)
    const rawYaw: number[] = []
    const outYaw: number[] = []
    const rawZ: number[] = []
    const outZ: number[] = []
    for (let i = 0; i < 300; i += 1) {
      const yaw = rand() * THREE.MathUtils.degToRad(0.8)
      const z = -50 + rand() * 0.5
      const out = stabilizer.filter(pose(0, yaw, i * 33.3, z))
      rawYaw.push(yaw)
      rawZ.push(z)
      outYaw.push(2 * Math.asin(out.rotation.y))
      outZ.push(out.position.z)
    }
    expect(stdDev(outYaw.slice(30))).toBeLessThan(stdDev(rawYaw.slice(30)) * 0.4)
    expect(stdDev(outZ.slice(30))).toBeLessThan(stdDev(rawZ.slice(30)) * 0.4)
  })

  it('holds output for repeated timestamps and restarts after a tracking gap', () => {
    const stabilizer = new PoseStabilizer()
    stabilizer.filter(pose(0, 0, 0))
    const held = stabilizer.filter(pose(5, 0, 0))
    expect(held.position.x).toBe(0)

    const afterGap = stabilizer.filter(pose(10, 0, 2000))
    expect(afterGap.position.x).toBe(10)
  })

  it('preserves metadata', () => {
    const stabilizer = new PoseStabilizer()
    const out = stabilizer.filter(pose(1, 0.1, 123))
    expect(out.timestampMs).toBe(123)
    expect(out.trackingState).toBe('detected')
  })
})
