import type { FormEvent, RefObject } from 'react'
import type { PromptCalibration, ReferenceImage, Settings } from '../spec/contracts'
import { maxPartsByAssetType } from '../spec/schema'
import { Icon } from './Icon'
import { icons } from './icons'
import { imageUrl } from './referenceImage'

export type Message = {
  role: 'user' | 'forma'
  text: string
  image?: ReferenceImage
  calibration?: string
  meta?: string
  error?: boolean
}

type CreatePanelProps = {
  messages: Message[]
  busy: boolean
  canClearChat: boolean
  prompt: string
  image: ReferenceImage | null
  settings: Settings
  calibration: PromptCalibration
  targetBudget: number
  showCalibratedPrompt: boolean
  promptInputRef: RefObject<HTMLTextAreaElement | null>
  onPromptChange(value: string): void
  onToggleCalibratedPrompt(): void
  onAttach(file: File | undefined): void
  onClearImage(): void
  onClearChat(): void
  onGenerate(event?: FormEvent): void
  onRefine(): void
}

export function CreatePanel({
  messages,
  busy,
  canClearChat,
  prompt,
  image,
  settings,
  calibration,
  targetBudget,
  showCalibratedPrompt,
  promptInputRef,
  onPromptChange,
  onToggleCalibratedPrompt,
  onAttach,
  onClearImage,
  onClearChat,
  onGenerate,
  onRefine,
}: CreatePanelProps) {
  return (
    <aside className="panel create">
      <div className="panel-heading">
        <span className="title"><Icon src={icons.sparkles} />Create</span>
        <button
          type="button"
          className="panel-action"
          onClick={onClearChat}
          disabled={!canClearChat}
          aria-label="Clear prompt and start a new chat"
          title="Clear prompt and start a new chat"
        >
          <Icon src={icons.rotate} size={11} />
          Clear prompt
        </button>
      </div>
      <div className="conversation">
        <div className="session"><span>SESSION · {messages.filter((m) => m.role === 'user').length} PROMPTS</span></div>
        {messages.length === 0 && (
          <div className="message forma">
            <span className="author"><Icon src={icons.boxSmall} size={12} />Forma</span>
            <p>Describe a game-ready prop or character and I will build a low-poly mesh for Unity. Pick a sample below the preview to start from one.</p>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="message">
              <span className="author">You</span>
              <div className="bubble">
                {m.image && <img className="reference" src={imageUrl(m.image)} alt="Reference" />}
                {m.text && <p>{m.text}</p>}
              </div>
              {m.calibration && <span className="receipt calibration-receipt">{m.calibration}</span>}
            </div>
          ) : (
            <div key={i} className="message forma">
              <span className="author"><Icon src={icons.boxSmall} size={12} />Forma</span>
              <p className={m.error ? 'bad' : ''}>{m.text}</p>
              {m.meta && <span className="receipt"><Icon src={icons.check} size={12} />{m.meta}</span>}
            </div>
          ),
        )}
        {busy && <div className="activity"><img className="spin" src={icons.loaderLime} width={13} height={13} alt="" />Generating your asset…</div>}
      </div>
      <form className="composer" onSubmit={onGenerate}>
        <div className="calibration">
          <div className="calibration-head">
            <span className="calibration-title"><Icon src={icons.sliders} size={11} />Inspector calibration</span>
            <div className="calibration-actions">
              <span className="mono">{targetBudget.toLocaleString()} TRIS</span>
              <button
                type="button"
                className="calibration-toggle mono"
                aria-expanded={showCalibratedPrompt}
                onClick={onToggleCalibratedPrompt}
              >
                {showCalibratedPrompt ? 'Hide prompt' : 'Inspect'}
              </button>
            </div>
          </div>
          <div className="calibration-chips mono">
            <span className="chip accent">{settings.assetType} · {settings.platform}</span>
            <span className="chip">detail {Math.round(settings.detail * 100)} · {calibration.tags.detail}</span>
            <span className="chip">{calibration.tags.roundness} {Math.round(settings.roundness * 100)}</span>
            <span className="chip">{calibration.tags.surface} {Math.round(settings.jitter * 100)}</span>
            <span className="chip">{calibration.tags.palette} palette</span>
            <span className="chip">{calibration.tags.material}</span>
            <span className="chip">seed {settings.seed}</span>
          </div>
          {showCalibratedPrompt && <pre className="calibration-preview mono" aria-label="Calibrated prompt preview">{calibration.calibratedPrompt}</pre>}
        </div>
        <div className="prompt-input">
          {image && (
            <div className="attachment">
              <img src={imageUrl(image)} alt="Reference" />
              <button type="button" onClick={onClearImage} aria-label="Remove reference image">×</button>
            </div>
          )}
          <textarea
            ref={promptInputRef}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onGenerate() }}
            aria-label="Asset prompt"
            placeholder={image ? `Describe the ${settings.assetType} in the image (optional)…` : `Describe a game-ready ${settings.assetType}…`}
          />
          <div className="prompt-actions">
            <label className="icon-button" aria-label="Attach reference image" title="Attach reference image">
              <Icon src={icons.image} size={14} />
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { onAttach(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            <span className="mono">⌘ ↵</span>
          </div>
        </div>
        <div className="composer-actions">
          <button type="submit" className="primary" disabled={busy || (!prompt.trim() && !image)}>
            <Icon src={icons.sparklesDark} size={16} />{busy ? 'Generating…' : 'Generate asset'}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onRefine}>
            Refine look
          </button>
        </div>
        <div className="cost mono"><span>Calibrated via inspector</span><span>{maxPartsByAssetType[settings.assetType]} max parts</span></div>
      </form>
    </aside>
  )
}
