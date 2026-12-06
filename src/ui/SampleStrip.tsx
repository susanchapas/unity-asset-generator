import type { Settings } from '../spec/contracts'
import { samples, type SampleKey } from './samples'

type SampleStripProps = {
  assetType: Settings['assetType']
  selected: SampleKey | null
  onSelect(key: SampleKey): void
}

export function SampleStrip({ assetType, selected, onSelect }: SampleStripProps) {
  const keys = (Object.keys(samples) as SampleKey[]).filter((key) => samples[key].assetType === assetType)
  return (
    <div className="samples">
      <span className="samples-label">Samples</span>
      <div className="sample-row">
        {keys.map((key) => {
          const sample = samples[key]
          return (
            <button
              key={key}
              type="button"
              className={`sample-pill${selected === key ? ' current' : ''}`}
              onClick={() => onSelect(key)}
            >
              <span className="dots">
                {sample.palette.slice(0, 3).map((color) => (
                  <i key={color} style={{ background: color }} />
                ))}
              </span>
              <span>{sample.name}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
