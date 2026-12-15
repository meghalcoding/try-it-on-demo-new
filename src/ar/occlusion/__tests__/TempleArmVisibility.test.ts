import { describe, expect, it } from 'vitest'
import {
  ARM_MIN_ABS_X,
  ARM_TARGET_TIP_Z,
  EAR_FRONT_Z,
  HEAD_HALF_WIDTH_CM,
  computeArmFit,
  fitArmPoint,
  isUnoccludableArmFragment,
} from '../TempleArmVisibility'

// Typical catalog frame after auto-calibration (measured from aviator-001).
const AVIATOR = { hingeZ: 4.44, tipZ: -7.69, armHalfWidth: 6.33 }
const SHORT_ARMS = { hingeZ: 5.0, tipZ: -2.0, armHalfWidth: 6.3 }

describe('computeArmFit', () => {
  it('splays narrow arms out to the head width', () => {
    const fit = computeArmFit(AVIATOR)!
    expect(HEAD_HALF_WIDTH_CM).toBeGreaterThan(7)
    expect(fit.spread).toBeCloseTo(HEAD_HALF_WIDTH_CM + 0.15 - 6.33, 5)
    expect(fit.stretch).toBe(1)
  })

  it('lengthens arms that end before the ear, but never shortens', () => {
    const short = computeArmFit(SHORT_ARMS)!
    expect(short.stretch).toBeGreaterThan(1)
    const tip = fitArmPoint({ x: 6.3, y: 2, z: SHORT_ARMS.tipZ }, short)
    expect(tip.z).toBeLessThan(EAR_FRONT_Z)

    const long = computeArmFit({ hingeZ: 5, tipZ: -12, armHalfWidth: 6.3 })!
    expect(long.stretch).toBe(1)
    expect(ARM_TARGET_TIP_Z).toBeGreaterThan(-12)
  })

  it('never narrows arms that are already wide enough', () => {
    expect(computeArmFit({ hingeZ: 5, tipZ: -8, armHalfWidth: 8.5 })!.spread).toBe(0)
  })

  it('skips models with no arms', () => {
    expect(computeArmFit({ hingeZ: 5, tipZ: 4.8, armHalfWidth: 6.5 })).toBeNull()
    expect(computeArmFit({ hingeZ: 5, tipZ: -8, armHalfWidth: 4 })).toBeNull()
  })
})

describe('fitArmPoint', () => {
  const fit = computeArmFit(AVIATOR)!

  it('leaves the frame front and nose area untouched', () => {
    const lens = { x: 3.2, y: 2.5, z: 4.9 }
    expect(fitArmPoint(lens, fit)).toEqual(lens)
    const nosePad = { x: 1, y: 1, z: 2 }
    expect(fitArmPoint(nosePad, fit)).toEqual(nosePad)
    const hinge = { x: 6.3, y: 2.5, z: fit.hingeZ }
    expect(fitArmPoint(hinge, fit)).toEqual(hinge)
  })

  it('is continuous at the hinge and reaches the head width at the tip, both sides', () => {
    const justBehind = fitArmPoint({ x: 6.33, y: 2.5, z: fit.hingeZ - 0.01 }, fit)
    expect(justBehind.x - 6.33).toBeLessThan(0.01)
    const tipRight = fitArmPoint({ x: 6.33, y: 2.5, z: AVIATOR.tipZ }, fit)
    const tipLeft = fitArmPoint({ x: -6.33, y: 2.5, z: AVIATOR.tipZ }, fit)
    expect(tipRight.x).toBeCloseTo(HEAD_HALF_WIDTH_CM + 0.15, 5)
    expect(tipLeft.x).toBeCloseTo(-(HEAD_HALF_WIDTH_CM + 0.15), 5)
  })

  it('clears the canonical face side along the temple', () => {
    // Canonical surface: |x| 7.21 at z 0.07 and 7.74 at z -2.01 (temple height).
    expect(fitArmPoint({ x: 6.33, y: 2.3, z: 0.07 }, fit).x).toBeGreaterThan(7.21 - 0.3)
    expect(fitArmPoint({ x: 6.33, y: 2.3, z: -2.01 }, fit).x).toBeGreaterThan(7.74 - 0.3)
  })
})

describe('isUnoccludableArmFragment', () => {
  const hingeZ = 4.4
  const arm = { x: -7.3, y: 2.5, z: -1 }

  it('applies to the near-side arm seen from outside, in front of the ear', () => {
    const cameraYawedLeft = { x: -23, y: 0, z: 22 }
    expect(isUnoccludableArmFragment(arm, cameraYawedLeft, hingeZ)).toBe(true)
  })

  it('does not apply to the far-side arm or a frontal view', () => {
    const cameraYawedRight = { x: 23, y: 0, z: 22 }
    expect(isUnoccludableArmFragment(arm, cameraYawedRight, hingeZ)).toBe(false)
    expect(isUnoccludableArmFragment(arm, { x: -1.2, y: 0, z: 32 }, hingeZ)).toBe(false)
  })

  it('does not apply behind the ear front or to the frame front', () => {
    const camera = { x: -23, y: 0, z: 22 }
    expect(isUnoccludableArmFragment({ ...arm, z: EAR_FRONT_Z - 0.1 }, camera, hingeZ)).toBe(false)
    expect(isUnoccludableArmFragment({ ...arm, z: hingeZ + 0.1 }, camera, hingeZ)).toBe(false)
    expect(isUnoccludableArmFragment({ x: -(ARM_MIN_ABS_X - 0.1), y: 2, z: 0 }, camera, hingeZ)).toBe(false)
  })
})
