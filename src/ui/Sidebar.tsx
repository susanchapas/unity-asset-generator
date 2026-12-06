import type { CSSProperties, FormEvent, ReactNode, RefObject } from 'react'
import { getPlatformBudget, platformBudgets, type ReferenceImage, type Settings } from '../spec/contracts'
import { assetTypes, type AssetSpec } from '../spec/schema'
import { formatBytes } from './format'
import { Icon } from './Icon'
import { icons } from './icons'
import { imageUrl } from './referenceImage'

export type Format = 'glb' | 'obj' | 'json'
export type Status = { text: string; error?: boolean } | null

const formats: Record<Format, string> = { glb: 'GLB', obj: 'OBJ', json: 'JSON' }
const maxSeed = 2 ** 31 - 1

function Slider({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  return (
    <label className="param">
      <span>{label}</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        style={{ '--v': `${value * 100}%` } as CSSProperties}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <output>{Math.round(value * 100)}</output>
    </label>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="param">
      <span>{label}</span>
      {children}
    </label>
  )
}

type SidebarProps = {
  spec: AssetSpec
  settings: Settings
  triangles: number
  budget: number
  partIndex: number | null
  prompt: string
  image: ReferenceImage | null
  busy: boolean
  status: Status
  format: Format
  bytes: number | null
  promptInputRef: RefObject<HTMLTextAreaElement | null>
  onPromptChange(value: string): void
  onAttach(file: File | undefined): void
  onClearImage(): void
  onClearPrompt(): void
  onCancel(): void
  onGenerate(event?: FormEvent): void
  onRefine(): void
  onUpdate<K extends keyof Settings>(key: K, value: Settings[K]): void
  onSelectPart(index: number | null): void
  onFormatChange(format: Format): void
  onExport(): void
}

function CreateForm({
  assetType, prompt, image, busy, status, promptInputRef,
  onPromptChange, onAttach, onClearImage, onClearPrompt, onCancel, onGenerate, onRefine,
}: Pick<SidebarProps, 'prompt' | 'image' | 'busy' | 'status' | 'promptInputRef' | 'onPromptChange' | 'onAttach' | 'onClearImage' | 'onClearPrompt' | 'onCancel' | 'onGenerate' | 'onRefine'> & { assetType: Settings['assetType'] }) {
  const placeholder = image ? 'Add details (optional)…' : assetType === 'character' ? 'Describe a character…' : 'Describe a prop…'
  return (
    <form className="create-form" onSubmit={onGenerate}>
      <div className="prompt-box">
        {image && (
          <div className="attachment">
            <img src={imageUrl(image)} alt="Reference" />
            <button type="button" onClick={onClearImage} aria-label="Remove image" title="Remove image">×</button>
          </div>
        )}
        <textarea
          ref={promptInputRef}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onGenerate() }}
          aria-label="Asset prompt"
          placeholder={placeholder}
        />
        <div className="prompt-meta">
          <label className="text-btn" title="Attach a reference image">
            <Icon src={icons.image} size={14} />
            <span>Image</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { onAttach(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          {busy ? (
            <button type="button" className="text-btn" onClick={onCancel}>Cancel</button>
          ) : (prompt || image) ? (
            <button type="button" className="text-btn" onClick={onClearPrompt}>Clear</button>
          ) : null}
        </div>
      </div>

      <div className="create-actions">
        <button type="submit" className="primary" disabled={busy || (!prompt.trim() && !image)} title="Create a new 3D asset (Ctrl+Enter)">
          <Icon src={icons.sparklesDark} size={15} />
          {busy ? 'Generating…' : 'Generate'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onRefine} title="Re-render the current 3D view and improve its shape">
          Refine
        </button>
      </div>

      {status && <p role="status" className={status.error ? 'status bad' : 'status'}>{status.text}</p>}
    </form>
  )
}

function AdvancedSection({
  spec, settings, triangles, budget, partIndex, onUpdate, onSelectPart,
}: Pick<SidebarProps, 'spec' | 'settings' | 'triangles' | 'budget' | 'partIndex' | 'onUpdate' | 'onSelectPart'>) {
  const overBudget = triangles > budget
  return (
    <details className="advanced">
      <summary>
        <span>Advanced</span>
        <Icon src={icons.chevron} size={12} />
      </summary>
      <div className="advanced-body">
        <Field label="Platform">
          <select value={settings.platform} onChange={(e) => onUpdate('platform', e.target.value as Settings['platform'])}>
            {(Object.keys(platformBudgets) as Settings['platform'][]).map((p) => (
              <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)} · {getPlatformBudget(p, settings.assetType).toLocaleString()} tris</option>
            ))}
          </select>
        </Field>
        <Field label="Palette">
          <select value={settings.paletteStyle} onChange={(e) => onUpdate('paletteStyle', e.target.value as Settings['paletteStyle'])}>
            {['auto', 'warm', 'cool', 'pastel', 'muted'].map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </Field>
        <Field label="Material">
          <select value={settings.materialMode} onChange={(e) => onUpdate('materialMode', e.target.value as Settings['materialMode'])}>
            <option value="texture">Palette texture</option>
            <option value="vertexColor">Vertex color</option>
          </select>
        </Field>
        <div className="param">
          <span>Seed</span>
          <input
            className="seed-input mono"
            type="number"
            min="0"
            max={maxSeed}
            value={settings.seed}
            onChange={(e) => {
              const seed = Math.trunc(e.target.valueAsNumber)
              if (Number.isFinite(seed)) onUpdate('seed', Math.min(maxSeed, Math.max(0, seed)))
            }}
          />
          <button type="button" className="mini-btn" onClick={() => onUpdate('seed', Math.floor(Math.random() * maxSeed))} title="Randomize seed">
            Random
          </button>
        </div>
        <div className="parts-block">
          <div className="parts-head">
            <span>Parts ({spec.parts.length})</span>
            <span className={overBudget ? 'bad mono' : 'mono'}>{triangles.toLocaleString()} / {budget.toLocaleString()} tris</span>
          </div>
          <div className="meter"><i className={overBudget ? 'bad' : ''} style={{ width: `${Math.min(100, (triangles / budget) * 100)}%` }} /></div>
          <div className="parts">
            {spec.parts.map((part, i) => (
              <button key={`${part.name}-${i}`} type="button" className={partIndex === i ? 'active' : ''} onClick={() => onSelectPart(partIndex === i ? null : i)}>
                <i style={{ background: spec.palette[part.paletteIndex] }} />
                <span>{part.name}</span>
                <small className="mono">{part.primitive}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
    </details>
  )
}

function ExportFooter({ format, bytes, onFormatChange, onExport }: Pick<SidebarProps, 'format' | 'bytes' | 'onFormatChange' | 'onExport'>) {
  return (
    <footer className="export-footer">
      <div className="segmented">
        {(Object.keys(formats) as Format[]).map((key) => (
          <button key={key} type="button" className={format === key ? 'active' : ''} onClick={() => onFormatChange(key)}>
            {formats[key]}
          </button>
        ))}
      </div>
      <button type="button" className="secondary export-btn" onClick={onExport} title="Download for Unity (meters, Y-up)">
        <Icon src={icons.download} size={15} />
        Export {formats[format]}
        {format === 'glb' && bytes !== null ? ` · ${formatBytes(bytes)}` : ''}
      </button>
    </footer>
  )
}

export function Sidebar(props: SidebarProps) {
  const { spec, settings, onUpdate } = props
  return (
    <aside className="sidebar">
      <header className="sidebar-head">
        <div className="brand">
          <span className="brand-mark"><Icon src={icons.brand} size={16} /></span>
          <span className="brand-name">forma</span>
        </div>
        <div className="segmented type-toggle">
          {assetTypes.map((type) => (
            <button key={type} type="button" className={settings.assetType === type ? 'active' : ''} aria-pressed={settings.assetType === type} onClick={() => onUpdate('assetType', type)}>
              {type === 'prop' ? 'Prop' : 'Character'}
            </button>
          ))}
        </div>
      </header>

      <CreateForm {...props} assetType={settings.assetType} />

      <div className="sidebar-scroll">
        <section className="section">
          <Slider label="Detail" value={settings.detail} onChange={(v) => onUpdate('detail', v)} />
          <Slider label="Roundness" value={settings.roundness} onChange={(v) => onUpdate('roundness', v)} />
          <Slider label="Jitter" value={settings.jitter} onChange={(v) => onUpdate('jitter', v)} />
          <div className="swatches">
            {spec.palette.map((color) => <i key={color} style={{ background: color }} title={color} />)}
          </div>
        </section>
        <AdvancedSection {...props} />
      </div>

      <ExportFooter format={props.format} bytes={props.bytes} onFormatChange={props.onFormatChange} onExport={props.onExport} />
    </aside>
  )
}
