import { describe, expect, it } from 'vitest'
import { FrameTimeMeter, QUALITY_PRESETS, detectPerformanceTier } from '../PerformanceProfile'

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

describe('FrameTimeMeter', () => {
  it('averages samples and ignores invalid ones', () => {
    const meter = new FrameTimeMeter()
    expect(meter.getAverageFrameMs()).toBe(0)
    meter.record(Number.NaN)
    meter.record(-1)
    expect(meter.getAverageFrameMs()).toBe(0)
    meter.record(20)
    expect(meter.getAverageFrameMs()).toBe(20)
    for (let i = 0; i < 200; i += 1) meter.record(40)
    expect(meter.getAverageFrameMs()).toBeCloseTo(40, 3)
  })
})

describe('QUALITY_PRESETS', () => {
  it('only varies camera capture size, never render quality', () => {
    for (const preset of Object.values(QUALITY_PRESETS)) {
      expect(Object.keys(preset).sort()).toEqual(['cameraFrameRate', 'cameraHeight', 'cameraWidth'])
    }
  })
})
