/**
 * Device performance tiers and a runtime frame-budget governor.
 *
 * Low-end Android phones are typically limited by three things in this app:
 * the size of the camera frame MediaPipe has to upload and convert every
 * frame, the number of pixels WebGL has to shade (devicePixelRatio 2–3
 * screens), and MSAA. The tier picks safe starting values for all three, and
 * the governor then lowers the render resolution further if the measured
 * per-frame work still does not fit the camera's frame interval.
 */
export type PerformanceTier = 'low' | 'medium' | 'high'

export interface DeviceHints {
  readonly hardwareConcurrency?: number
  /** navigator.deviceMemory (Chromium only, GiB, capped at 8). */
  readonly deviceMemory?: number
  readonly userAgent?: string
}

export interface QualityPreset {
  /** Upper bound for the WebGL drawing-buffer pixel ratio. */
  readonly maxPixelRatio: number
  /** Lowest pixel ratio the governor may drop to. */
  readonly minPixelRatio: number
  /** MSAA. Fixed for the lifetime of a WebGL context. */
  readonly antialias: boolean
  readonly cameraWidth: number
  readonly cameraHeight: number
  readonly cameraFrameRate: number
}

export const QUALITY_PRESETS: Readonly<Record<PerformanceTier, QualityPreset>> = Object.freeze({
  low: Object.freeze({
    maxPixelRatio: 1,
    minPixelRatio: 0.75,
    antialias: false,
    cameraWidth: 640,
    cameraHeight: 480,
    cameraFrameRate: 30,
  }),
  medium: Object.freeze({
    maxPixelRatio: 1.5,
    minPixelRatio: 1,
    antialias: true,
    cameraWidth: 960,
    cameraHeight: 540,
    cameraFrameRate: 30,
  }),
  high: Object.freeze({
    maxPixelRatio: 2,
    minPixelRatio: 1,
    antialias: true,
    cameraWidth: 1280,
    cameraHeight: 720,
    cameraFrameRate: 30,
  }),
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

export interface FrameBudgetGovernorOptions {
  readonly maxPixelRatio: number
  readonly minPixelRatio: number
  /** Target per-frame work (tracking + render), ms. */
  readonly budgetMs?: number
  readonly step?: number
}

/** EMA weight for each new frame-time sample. */
const SAMPLE_WEIGHT = 0.1
/** Frames the average must stay over budget before stepping down (~1 s at 30 fps). */
const DOWNGRADE_FRAMES = 30
/** Frames the average must stay well under budget before stepping up (~5 s). */
const UPGRADE_FRAMES = 150
const UPGRADE_HEADROOM = 0.55

/**
 * Lowers the render pixel ratio when per-frame work stays over budget and
 * raises it again, slowly, when there is plenty of headroom. Hysteresis keeps
 * it from oscillating.
 */
export class FrameBudgetGovernor {
  private readonly maxPixelRatio: number
  private readonly minPixelRatio: number
  private readonly budgetMs: number
  private readonly step: number
  private pixelRatio: number
  private averageMs: number | null = null
  private overBudgetFrames = 0
  private underBudgetFrames = 0

  constructor(options: FrameBudgetGovernorOptions) {
    this.maxPixelRatio = options.maxPixelRatio
    this.minPixelRatio = Math.min(options.minPixelRatio, options.maxPixelRatio)
    this.budgetMs = options.budgetMs ?? 26
    this.step = options.step ?? 0.25
    this.pixelRatio = this.maxPixelRatio
  }

  getPixelRatio(): number {
    return this.pixelRatio
  }

  getAverageFrameMs(): number {
    return this.averageMs ?? 0
  }

  /** Feed one frame's work time. Returns true when the pixel ratio changed. */
  record(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs < 0) return false
    this.averageMs = this.averageMs === null ? frameMs : this.averageMs + SAMPLE_WEIGHT * (frameMs - this.averageMs)

    if (this.averageMs > this.budgetMs) {
      this.overBudgetFrames += 1
      this.underBudgetFrames = 0
    } else if (this.averageMs < this.budgetMs * UPGRADE_HEADROOM) {
      this.underBudgetFrames += 1
      this.overBudgetFrames = 0
    } else {
      this.overBudgetFrames = 0
      this.underBudgetFrames = 0
    }

    if (this.overBudgetFrames >= DOWNGRADE_FRAMES && this.pixelRatio > this.minPixelRatio) {
      this.pixelRatio = Math.max(this.minPixelRatio, this.pixelRatio - this.step)
      this.overBudgetFrames = 0
      // Let the new resolution settle before judging again.
      this.averageMs = null
      return true
    }

    if (this.underBudgetFrames >= UPGRADE_FRAMES && this.pixelRatio < this.maxPixelRatio) {
      this.pixelRatio = Math.min(this.maxPixelRatio, this.pixelRatio + this.step)
      this.underBudgetFrames = 0
      this.averageMs = null
      return true
    }

    return false
  }
}
