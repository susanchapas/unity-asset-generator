import { useState } from 'react'
import type { Vec3 } from '../editor/specEdits'

type NumInputProps = {
  value: number
  step?: number
  min?: number
  max?: number
  precision?: number
  prefix?: string
  ariaLabel?: string
  onCommit(value: number): void
}

export function NumInput({ value, step = 0.05, min, max, precision = 3, prefix, ariaLabel, onCommit }: NumInputProps) {
  const format = (n: number) => String(Number(n.toFixed(precision)))
  const [draft, setDraft] = useState('')
  const [focused, setFocused] = useState(false)

  const commit = () => {
    const parsed = Number(draft)
    if (!Number.isFinite(parsed)) return
    let clamped = parsed
    if (min !== undefined) clamped = Math.max(min, clamped)
    if (max !== undefined) clamped = Math.min(max, clamped)
    if (Math.abs(clamped - value) > 1e-6) onCommit(clamped)
  }

  return (
    <label className="vec-field">
      {prefix && <small>{prefix}</small>}
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        aria-label={ariaLabel}
        value={focused ? draft : format(value)}
        onFocus={(e) => {
          setFocused(true)
          setDraft(format(value))
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false)
          commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            setFocused(false)
            e.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

type Vec3RowProps = {
  label: string
  value: Vec3
  step?: number
  min?: number
  max?: number
  precision?: number
  onChange(next: Vec3): void
}

const axes = ['X', 'Y', 'Z'] as const

export function Vec3Row({ label, value, step = 0.05, min, max, precision = 3, onChange }: Vec3RowProps) {
  return (
    <div className="param vec-row">
      <span>{label}</span>
      <div className="vec3">
        {axes.map((axis, i) => (
          <NumInput
            key={axis}
            prefix={axis}
            ariaLabel={`${label} ${axis}`}
            value={value[i]}
            step={step}
            min={min}
            max={max}
            precision={precision}
            onCommit={(val) => {
              const next = [...value] as Vec3
              next[i] = val
              onChange(next)
            }}
          />
        ))}
      </div>
    </div>
  )
}
