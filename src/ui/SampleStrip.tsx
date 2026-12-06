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
      <div className="samples-heading">
        <b>{assetType === 'character' ? 'Character samples' : 'Prop samples'}</b>
        <span className="mono">{String(keys.length).padStart(2, '0')}</span>
      </div>
      <div className="sample-row">
        {keys.map((key) => {
          const sample = samples[key]
          return (
            <button key={key} className={`sample${selected === key ? ' current' : ''}`} onClick={() => onSelect(key)}>
              <span className="thumb">{sample.palette.slice(0, 4).map((color) => <i key={color} style={{ background: color }} />)}</span>
              <span className="sample-details">
                <span className="mono">{sample.parts.length} PARTS{selected === key && <small>LOADED</small>}</span>
                <b>{sample.name}</b>
                <small className="mono">{sample.palette.length} colors · {sample.pivot}</small>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
