import { useState } from 'react'
import type { PoseSmoothingSettings } from '../ar/PoseSmoother'

export interface MotionSyncOptions {
  /** Adaptive One Euro filter on each tracked pose. */
  readonly stabilization: boolean
  /** Draw the camera frame and the glasses from the same tracked frame. */
  readonly frameLocked: boolean
}

export const DEFAULT_MOTION_SYNC_OPTIONS: MotionSyncOptions = Object.freeze({
  stabilization: true,
  frameLocked: true,
})

export interface SmoothingPanelProps {
  readonly settings: PoseSmoothingSettings
  readonly motionSyncOptions: MotionSyncOptions
  readonly onMotionSyncOptionsChange: (options: MotionSyncOptions) => void
  readonly onChange: (settings: PoseSmoothingSettings) => void
  readonly onReset: () => void
  readonly onExport: () => void
}

type SmoothingKey = keyof PoseSmoothingSettings

type SliderSpec = {
  readonly key: SmoothingKey
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step: number
  readonly help: string
}

const SLIDER_MIN = 0
const SLIDER_MAX = 100

const SLIDER_SPECS: readonly SliderSpec[] = [
  {
    key: 'positionHalfLifeSeconds',
    label: 'Position / scale response',
    min: 0,
    max: 0.3,
    step: 0.001,
    help: '0 = glasses snap instantly to the tracked face, no lag. Higher trades some of that immediacy for less jitter.',
  },
  {
    key: 'rotationHalfLifeSeconds',
    label: 'Rotation response',
    min: 0,
    max: 0.3,
    step: 0.001,
    help: '0 = head rotation is followed instantly, no lag. Higher damps fast turns at the cost of a slight delay.',
  },
]

export const DEFAULT_SMOOTHING_SETTINGS: PoseSmoothingSettings = Object.freeze({
  positionHalfLifeSeconds: 0,
  rotationHalfLifeSeconds: 0,
})

export function smoothingToSliderValues(
  settings: PoseSmoothingSettings,
): Partial<Record<SmoothingKey, number>> {
  return Object.fromEntries(
    SLIDER_SPECS.map((spec) => [spec.key, toSliderValue(settings[spec.key], spec)]),
  ) as Partial<Record<SmoothingKey, number>>
}

function toSliderValue(value: number, spec: SliderSpec): number {
  const normalized = (value - spec.min) / (spec.max - spec.min)
  return Math.round(Math.min(1, Math.max(0, normalized)) * SLIDER_MAX)
}

function fromSliderValue(sliderValue: number, spec: SliderSpec): number {
  const normalized = sliderValue / SLIDER_MAX
  const raw = spec.min + normalized * (spec.max - spec.min)
  const precision = Math.max(0, Math.ceil(-Math.log10(spec.step)))
  const factor = 10 ** precision
  return Math.round(raw * factor) / factor
}

export function SmoothingPanel({
  settings,
  motionSyncOptions,
  onMotionSyncOptionsChange,
  onChange,
  onReset,
  onExport,
}: SmoothingPanelProps) {
  const [activeKey, setActiveKey] = useState<SmoothingKey | null>(null)

  const updateValue = (spec: SliderSpec, sliderValue: number) => {
    setActiveKey(spec.key)
    onChange({
      ...settings,
      [spec.key]: fromSliderValue(sliderValue, spec),
    })
  }

  return (
    <section className="smoothing-panel" aria-label="Motion smoothing controls">
      <div className="smoothing-panel__header">
        <div>
          <p className="eyebrow">Motion</p>
          <h2>Tracking smoothing</h2>
          <p className="smoothing-panel__description">
            Adaptive stabilization (One Euro filter) removes jitter when the head is still and
            opens up during fast motion so the glasses keep up. Frame-locked video draws the camera
            image and the glasses from the same tracked frame, so the glasses never trail the face.
            The extra half-life sliders below default to 0 and only add further smoothing.
          </p>
        </div>
        <span className="calibration-panel__active" aria-live="polite">
          {activeKey ? `${activeKey} adjusted` : 'Live'}
        </span>
      </div>

      <div className="calibration-panel__controls">
        <label className="calibration-control">
          <input
            type="checkbox"
            checked={motionSyncOptions.stabilization}
            onChange={(event) => onMotionSyncOptionsChange({ ...motionSyncOptions, stabilization: event.target.checked })}
          />{' '}
          Adaptive stabilization (One Euro)
        </label>
        <label className="calibration-control">
          <input
            type="checkbox"
            checked={motionSyncOptions.frameLocked}
            onChange={(event) => onMotionSyncOptionsChange({ ...motionSyncOptions, frameLocked: event.target.checked })}
          />{' '}
          Frame-locked video (glasses and face from the same frame)
        </label>
        {SLIDER_SPECS.map((spec) => {
          const value = settings[spec.key]
          const sliderValue = toSliderValue(value, spec)
          const inputId = `smoothing-${spec.key}`

          return (
            <div className="calibration-control" key={spec.key}>
              <div className="calibration-control__header">
                <label htmlFor={inputId}>{spec.label}</label>
                <output htmlFor={inputId}>{value.toFixed(3)} s</output>
              </div>
              <input
                id={inputId}
                type="range"
                min={SLIDER_MIN}
                max={SLIDER_MAX}
                step={1}
                value={sliderValue}
                onChange={(event) => updateValue(spec, Number(event.target.value))}
                aria-label={spec.label}
              />
              <div className="calibration-control__meta">
                <span>{spec.min.toFixed(2)} s</span>
                <span>{spec.help}</span>
                <span>{spec.max.toFixed(2)} s</span>
              </div>
            </div>
          )
        })}
      </div>

      <div className="calibration-panel__actions">
        <button type="button" className="calibration-button calibration-button--secondary" onClick={onReset}>
          Reset
        </button>
        <button type="button" className="calibration-button" onClick={onExport}>
          Export Motion JSON
        </button>
      </div>
    </section>
  )
}
