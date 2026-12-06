import type { CSSProperties, ReactNode } from 'react'
import { getPlatformBudget, platformBudgets, type PromptCalibration, type Settings } from '../spec/contracts'
import { assetTypes, type AssetSpec } from '../spec/schema'
import { formatBytes } from './format'
import { Icon } from './Icon'
import { icons } from './icons'

export type Format = 'glb' | 'obj' | 'json'

const formats: Record<Format, string> = { glb: 'GLB', obj: 'OBJ', json: 'JSON' }
const maxSeed = 2 ** 31 - 1

function Category({ icon, title, summary, bad, open, children }: { icon: string; title: string; summary: string; bad?: boolean; open?: boolean; children: ReactNode }) {
  return (
    <details className="category" open={open}>
      <summary><Icon src={icon} />{title}<span className={bad ? 'bad' : ''}>{summary}<Icon src={icons.chevron} size={12} /></span></summary>
      <div className="category-body">{children}</div>
    </details>
  )
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  return (
    <label className="param">
      <span>{label}</span>
      <input type="range" min="0" max="1" step="0.01" value={value} style={{ '--v': `${value * 100}%` } as CSSProperties} onChange={(e) => onChange(e.target.valueAsNumber)} />
      <output>{Math.round(value * 100)}</output>
    </label>
  )
}

function Selector({ label, children }: { label: string; children: ReactNode }) {
  return <label className="param"><span>{label}</span>{children}</label>
}

type InspectorPanelProps = {
  spec: AssetSpec
  settings: Settings
  calibration: PromptCalibration
  triangles: number
  budget: number
  overBudget: boolean
  partIndex: number | null
  format: Format
  bytes: number | null
  onUpdate<K extends keyof Settings>(key: K, value: Settings[K]): void
  onSelectPart(index: number | null): void
  onFormatChange(format: Format): void
  onExport(): void
}

export function InspectorPanel({
  spec,
  settings,
  calibration,
  triangles,
  budget,
  overBudget,
  partIndex,
  format,
  bytes,
  onUpdate,
  onSelectPart,
  onFormatChange,
  onExport,
}: InspectorPanelProps) {
  return (
    <aside className="panel inspector">
      <div className="panel-heading"><span className="title">Asset inspector</span><span className="mono">{settings.platform.toUpperCase()} PRESET</span></div>
      <div className="inspector-scroll">
        <div className="inspector-calibration-note mono"><Icon src={icons.sparkles} size={11} /><span>Calibrates live preview &amp; next prompt</span></div>
        <div className="asset-type">
          <span className="mono">ASSET TYPE</span>
          <div className="segmented">
            {assetTypes.map((type) => (
              <button
                key={type}
                type="button"
                className={settings.assetType === type ? 'active' : ''}
                aria-pressed={settings.assetType === type}
                onClick={() => onUpdate('assetType', type)}
              >
                {type === 'prop' ? 'Prop' : 'Character'}
              </button>
            ))}
          </div>
        </div>
        <Category icon={icons.shapes} title="Shape & style" summary={`${calibration.tags.roundness.toUpperCase()} · ${calibration.tags.detail.toUpperCase()}`} open>
          <Slider label="Detail" value={settings.detail} onChange={(v) => onUpdate('detail', v)} />
          <Slider label="Roundness" value={settings.roundness} onChange={(v) => onUpdate('roundness', v)} />
          <Slider label="Surface jitter" value={settings.jitter} onChange={(v) => onUpdate('jitter', v)} />
          <Selector label="Platform">
            <select value={settings.platform} onChange={(e) => onUpdate('platform', e.target.value as Settings['platform'])}>
              {(Object.keys(platformBudgets) as Settings['platform'][]).map((p) => (
                <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)} · {getPlatformBudget(p, settings.assetType).toLocaleString()} tris</option>
              ))}
            </select>
          </Selector>
        </Category>
        <Category icon={icons.palette} title="Palette & textures" summary={`${settings.paletteStyle.toUpperCase()} · ${calibration.tags.material.toUpperCase()}`} open>
          <div className="swatches">{spec.palette.map((color) => <i key={color} style={{ background: color }} title={color} />)}</div>
          <Selector label="Palette style">
            <select value={settings.paletteStyle} onChange={(e) => onUpdate('paletteStyle', e.target.value as Settings['paletteStyle'])}>
              {['auto', 'warm', 'cool', 'pastel', 'muted'].map((name) => <option key={name}>{name}</option>)}
            </select>
          </Selector>
          <Selector label="Material">
            <select value={settings.materialMode} onChange={(e) => onUpdate('materialMode', e.target.value as Settings['materialMode'])}>
              <option value="texture">Palette texture</option>
              <option value="vertexColor">Vertex color</option>
            </select>
          </Selector>
        </Category>
        <Category icon={icons.network} title="Geometry & topology" summary={`${triangles.toLocaleString()} / ${budget.toLocaleString()}`} bad={overBudget}>
          <div className="meter"><i className={overBudget ? 'bad' : ''} style={{ width: `${Math.min(100, (triangles / budget) * 100)}%` }} /></div>
          <div className="parts">
            {spec.parts.map((part, i) => (
              <button key={`${part.name}-${i}`} className={partIndex === i ? 'active' : ''} onClick={() => onSelectPart(partIndex === i ? null : i)}>
                <i style={{ background: spec.palette[part.paletteIndex] }} /><span>{part.name}</span><small className="mono">{part.primitive}</small>
              </button>
            ))}
          </div>
        </Category>
        <Category icon={icons.sliders} title="Generation" summary={`SEED ${settings.seed}`}>
          <div className="param">
            <span>Seed</span>
            <label className="numeric">
              <small>SEED</small>
              <input
                type="number"
                min="0"
                max={maxSeed}
                value={settings.seed}
                onChange={(e) => {
                  const seed = Math.trunc(e.target.valueAsNumber)
                  if (Number.isFinite(seed)) onUpdate('seed', Math.min(maxSeed, Math.max(0, seed)))
                }}
              />
            </label>
            <button className="icon-button" onClick={() => onUpdate('seed', Math.floor(Math.random() * maxSeed))} aria-label="Randomize seed">
              <Icon src={icons.shuffle} size={13} />
            </button>
          </div>
        </Category>
      </div>
      <div className="export">
        <div className="export-heading"><b>Export asset</b><span className="mono">SCALE 1.0 · METERS · Y-UP</span></div>
        <div className="segmented">
          {(Object.keys(formats) as Format[]).map((key) => (
            <button key={key} className={format === key ? 'active' : ''} onClick={() => onFormatChange(key)}>{formats[key]}</button>
          ))}
        </div>
        <div className="export-meta mono">
          <span>Est. GLB {formatBytes(bytes)}</span>
          <span>{format === 'obj' ? 'ZIP · OBJ + MTL + PNG' : format === 'json' ? 'ASSET SPEC' : 'UNITY RECOMMENDED'}</span>
        </div>
        <button className="secondary" onClick={onExport}><Icon src={icons.download} size={16} />Export {spec.name}</button>
      </div>
    </aside>
  )
}
