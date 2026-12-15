/**
 * Device performance tiers.
 *
 * On low-end Android phones the per-frame cost that can be cut without any
 * visible effect on the glasses is the camera capture size: MediaPipe has to
 * upload and convert every camera frame before its model (which runs at a
 * fixed small input size) sees it.
 */
export type PerformanceTier = 'low' | 'medium' | 'high'

export interface DeviceHints {
  readonly hardwareConcurrency?: number
  /** navigator.deviceMemory (Chromium only, GiB, capped at 8). */
  readonly deviceMemory?: number
  readonly userAgent?: string
}

export interface QualityPreset {
  readonly cameraWidth: number
  readonly cameraHeight: number
  readonly cameraFrameRate: number
}

/**
 * Only the camera capture size varies by tier. The glasses are always
 * rendered at full device resolution (pixel ratio up to 2) with MSAA: their
 * sharpness is the product, so it is never traded for speed.
 */
export const QUALITY_PRESETS: Readonly<Record<PerformanceTier, QualityPreset>> = Object.freeze({
  low: Object.freeze({ cameraWidth: 640, cameraHeight: 480, cameraFrameRate: 30 }),
  medium: Object.freeze({ cameraWidth: 960, cameraHeight: 540, cameraFrameRate: 30 }),
  high: Object.freeze({ cameraWidth: 1280, cameraHeight: 720, cameraFrameRate: 30 }),
})

export function detectPerformanceTier(hints: DeviceHints): PerformanceTier {
  const userAgent = hints.userAgent ?? ''
  const isAndroid = /Android/i.test(userAgent)
  const isMobile = isAndroid || /iPhone|iPad|iPod|Mobile/i.test(userAgent)
  const cores = hints.hardwareConcurrency
  const memory = hints.deviceMemory

  if (memory !== undefined && memory <= 2) return 'low'
  if (cores !== undefined && cores <= 4 && isMobile) return 'low'
  if (isAndroid && memory !== undefined && memory <= 4) return 'low'
  if (isMobile) return 'medium'
  if ((cores !== undefined && cores <= 4) || (memory !== undefined && memory <= 4)) return 'medium'
  return 'high'
}

export function detectCurrentPerformanceTier(): PerformanceTier {
  if (typeof navigator === 'undefined') return 'high'
  const nav = navigator as Navigator & { deviceMemory?: number }
  return detectPerformanceTier({
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    userAgent: nav.userAgent,
  })
}

/** EMA weight for each new frame-time sample. */
const SAMPLE_WEIGHT = 0.1

/** Smoothed per-frame work time (tracking + render), for diagnostics. */
export class FrameTimeMeter {
  private averageMs: number | null = null

  record(frameMs: number): void {
    if (!Number.isFinite(frameMs) || frameMs < 0) return
    this.averageMs = this.averageMs === null ? frameMs : this.averageMs + SAMPLE_WEIGHT * (frameMs - this.averageMs)
  }

  getAverageFrameMs(): number {
    return this.averageMs ?? 0
  }
}
