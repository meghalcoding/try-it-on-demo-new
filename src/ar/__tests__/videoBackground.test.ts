import { describe, expect, it } from 'vitest'
import { computeBackgroundCoverTransform } from '../videoBackground'

// Map a screen u in [0,1] to the video u the background samples.
const sampleU = (t: ReturnType<typeof computeBackgroundCoverTransform>, u: number) => u * t.repeatX + t.offsetX
const sampleV = (t: ReturnType<typeof computeBackgroundCoverTransform>, v: number) => v * t.repeatY + t.offsetY

describe('computeBackgroundCoverTransform', () => {
  it('crops the sides of a wide video on a portrait screen, centred', () => {
    const t = computeBackgroundCoverTransform(390, 844, 1280, 720, false)
    const visible = (390 / 844) / (1280 / 720)
    expect(sampleU(t, 0)).toBeCloseTo((1 - visible) / 2)
    expect(sampleU(t, 1)).toBeCloseTo((1 + visible) / 2)
    expect(sampleV(t, 0)).toBeCloseTo(0)
    expect(sampleV(t, 1)).toBeCloseTo(1)
  })

  it('crops top and bottom of a portrait video on a wide screen', () => {
    const t = computeBackgroundCoverTransform(1600, 900, 720, 1280, false)
    const visible = (720 / 1280) / (1600 / 900)
    expect(sampleU(t, 0)).toBeCloseTo(0)
    expect(sampleU(t, 1)).toBeCloseTo(1)
    expect(sampleV(t, 0)).toBeCloseTo((1 - visible) / 2)
    expect(sampleV(t, 1)).toBeCloseTo((1 + visible) / 2)
  })

  it('mirrors horizontally like CSS scaleX(-1)', () => {
    const plain = computeBackgroundCoverTransform(390, 844, 1280, 720, false)
    const mirrored = computeBackgroundCoverTransform(390, 844, 1280, 720, true)
    expect(sampleU(mirrored, 0)).toBeCloseTo(sampleU(plain, 1))
    expect(sampleU(mirrored, 1)).toBeCloseTo(sampleU(plain, 0))
    expect(sampleU(mirrored, 0.5)).toBeCloseTo(0.5)
  })

  it('falls back to a full-frame mapping for invalid sizes', () => {
    const t = computeBackgroundCoverTransform(0, 0, 0, 0, false)
    expect(t).toEqual({ repeatX: 1, repeatY: 1, offsetX: 0, offsetY: 0 })
  })
})
