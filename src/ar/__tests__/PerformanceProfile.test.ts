import { describe, expect, it } from 'vitest'
import { FrameBudgetGovernor, detectPerformanceTier } from '../PerformanceProfile'

const ANDROID = 'Mozilla/5.0 (Linux; Android 12; SM-A125F) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'

describe('detectPerformanceTier', () => {
  it('treats budget Android phones as low', () => {
    expect(detectPerformanceTier({ userAgent: ANDROID, hardwareConcurrency: 8, deviceMemory: 3 })).toBe('low')
    expect(detectPerformanceTier({ userAgent: ANDROID, hardwareConcurrency: 4, deviceMemory: 8 })).toBe('low')
    expect(detectPerformanceTier({ userAgent: ANDROID, hardwareConcurrency: 8, deviceMemory: 2 })).toBe('low')
  })

  it('treats capable phones as medium', () => {
    expect(detectPerformanceTier({ userAgent: ANDROID, hardwareConcurrency: 8, deviceMemory: 8 })).toBe('medium')
    expect(detectPerformanceTier({ userAgent: IPHONE, hardwareConcurrency: 6 })).toBe('medium')
  })

  it('treats desktops as high unless clearly weak', () => {
    expect(detectPerformanceTier({ userAgent: DESKTOP, hardwareConcurrency: 8, deviceMemory: 8 })).toBe('high')
    expect(detectPerformanceTier({ userAgent: DESKTOP, hardwareConcurrency: 2, deviceMemory: 4 })).toBe('medium')
    expect(detectPerformanceTier({})).toBe('high')
  })
})

describe('FrameBudgetGovernor', () => {
  it('steps the pixel ratio down after sustained overload, not on a single spike', () => {
    const governor = new FrameBudgetGovernor({ maxPixelRatio: 1.5, minPixelRatio: 1, budgetMs: 26 })
    governor.record(200)
    for (let i = 0; i < 5; i += 1) governor.record(10)
    expect(governor.getPixelRatio()).toBe(1.5)

    let changed = false
    for (let i = 0; i < 60 && !changed; i += 1) changed = governor.record(45)
    expect(changed).toBe(true)
    expect(governor.getPixelRatio()).toBe(1.25)
  })

  it('never goes below the minimum', () => {
    const governor = new FrameBudgetGovernor({ maxPixelRatio: 1, minPixelRatio: 0.75 })
    for (let i = 0; i < 1000; i += 1) governor.record(80)
    expect(governor.getPixelRatio()).toBe(0.75)
  })

  it('recovers slowly when there is lots of headroom', () => {
    const governor = new FrameBudgetGovernor({ maxPixelRatio: 2, minPixelRatio: 1 })
    for (let i = 0; i < 40; i += 1) governor.record(60)
    expect(governor.getPixelRatio()).toBeLessThan(2)
    const reduced = governor.getPixelRatio()
    for (let i = 0; i < 100; i += 1) governor.record(5)
    expect(governor.getPixelRatio()).toBe(reduced)
    for (let i = 0; i < 100; i += 1) governor.record(5)
    expect(governor.getPixelRatio()).toBeGreaterThan(reduced)
  })

  it('ignores invalid samples', () => {
    const governor = new FrameBudgetGovernor({ maxPixelRatio: 2, minPixelRatio: 1 })
    expect(governor.record(Number.NaN)).toBe(false)
    expect(governor.record(-1)).toBe(false)
    expect(governor.getAverageFrameMs()).toBe(0)
  })
})
