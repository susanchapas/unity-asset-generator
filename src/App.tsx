import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Object3D } from 'three'
import { disposeObject, downloadBlob, exportGlb, exportObjZip, paintAsset, sanitizeFileName } from './export'
import { buildPromptCalibration, formatCalibrationSummary } from './gemini/calibration'
import { requestSpec } from './gemini/client'
import { buildAsset } from './geometry'
import { defaultSettings, getPlatformBudget, type ReferenceImage, type Settings } from './spec/contracts'
import type { AssetSpec } from './spec/schema'
import { CreatePanel, type Message } from './ui/CreatePanel'
import { Icon } from './ui/Icon'
import { icons } from './ui/icons'
import { InspectorPanel, type Format } from './ui/InspectorPanel'
import { loadReferenceImage } from './ui/referenceImage'
import { samples, type SampleKey } from './ui/samples'
import { SampleStrip } from './ui/SampleStrip'
import { captureThreeViewSnapshot } from './ui/snapshot'
import { Stage, type PartEdit } from './ui/Stage'

function useDebouncedGlbBytes(object: Object3D) {
  const [glbSize, setGlbSize] = useState<{ object: Object3D; bytes: number } | null>(null)
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      exportGlb(object).then((blob) => {
        if (!cancelled) setGlbSize({ object, bytes: blob.size })
      }, () => {})
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [object])
  return glbSize?.object === object ? glbSize.bytes : null
}

export default function App() {
  const [selected, setSelected] = useState<SampleKey | null>('tree')
  const [spec, setSpec] = useState<AssetSpec>(samples.tree)
  const [assetId, setAssetId] = useState(0)
  const [partIndex, setPartIndex] = useState<number | null>(null)
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<ReferenceImage | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [showCalibratedPrompt, setShowCalibratedPrompt] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [format, setFormat] = useState<Format>('glb')
  const promptInputRef = useRef<HTMLTextAreaElement>(null)
  const requestControllerRef = useRef<AbortController | null>(null)
  const chatSessionRef = useRef(0)

  const canClearChat = busy || messages.length > 0 || prompt.length > 0 || image !== null
  const asset = useMemo(() => buildAsset(spec, settings), [spec, settings])
  const object = useMemo(() => paintAsset(asset, spec.palette, settings.materialMode), [asset, spec.palette, settings.materialMode])
  const calibration = useMemo(() => buildPromptCalibration(prompt, settings, Boolean(image)), [prompt, settings, image])
  const bytes = useDebouncedGlbBytes(object)
  const { triangles, budget } = asset
  const targetBudget = getPlatformBudget(settings.platform, settings.assetType)
  const fileName = sanitizeFileName(spec.name)
  const materialLabel = settings.materialMode === 'texture' ? 'Palette texture' : 'Vertex color'

  useEffect(() => () => asset.parts.forEach((p) => p.geometry.dispose()), [asset])
  useEffect(() => () => disposeObject(object), [object])
  useEffect(() => () => requestControllerRef.current?.abort(), [])

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings((current) => ({ ...current, [key]: value }))
  const loadSpec = (next: AssetSpec) => { setSpec(next); setPartIndex(null); setAssetId((n) => n + 1) }
  const chooseSample = (key: SampleKey) => {
    setSelected(key)
    loadSpec(samples[key])
    update('assetType', samples[key].assetType)
    setNotice('')
  }
  const editPart = (index: number, edit: PartEdit) => {
    setSpec((current) => ({ ...current, parts: current.parts.map((part, i) => (i === index ? { ...part, ...edit } : part)) }))
    setSelected(null)
  }
  const clearChat = () => {
    chatSessionRef.current += 1
    requestControllerRef.current?.abort()
    requestControllerRef.current = null
    setBusy(false); setMessages([]); setPrompt(''); setImage(null)
    setNotice('Started a new chat')
    promptInputRef.current?.focus()
  }
  const runSpecRequest = async (userMessage: Message, verb: 'created' | 'refined', run: (signal: AbortSignal) => Promise<AssetSpec>) => {
    const started = performance.now()
    const session = chatSessionRef.current
    const controller = new AbortController()
    requestControllerRef.current = controller
    setBusy(true); setPrompt(''); setImage(null); setNotice('')
    setMessages((current) => [...current, userMessage])
    try {
      const next = await run(controller.signal)
      if (chatSessionRef.current !== session || controller.signal.aborted) return
      loadSpec(next); setSelected(null)
      setMessages((current) => [...current, { role: 'forma', text: `${next.name} is ready: ${next.parts.length} parts, ${next.palette.length} colors.`, meta: `${verb} · ${Math.round((performance.now() - started) / 1000)}s` }])
    } catch (e) {
      if (chatSessionRef.current !== session || controller.signal.aborted) return
      setMessages((current) => [...current, { role: 'forma', text: e instanceof Error ? e.message : String(e), error: true }])
    } finally {
      if (requestControllerRef.current === controller) requestControllerRef.current = null
      if (chatSessionRef.current === session) setBusy(false)
    }
  }
  const generate = async (event?: FormEvent) => {
    event?.preventDefault()
    const text = prompt.trim()
    if (busy || (!text && !image)) return
    const requestImage = image ?? undefined
    const requestCalibration = buildPromptCalibration(text, settings, Boolean(requestImage))
    await runSpecRequest(
      { role: 'user', text, image: requestImage, calibration: formatCalibrationSummary(requestCalibration, settings) },
      'created',
      (signal) => requestSpec(text, settings, requestImage, requestCalibration, signal),
    )
  }
  const refineLook = async () => {
    if (busy) return
    const text = prompt.trim()
    const requestImage = image ?? undefined
    const requestCalibration = buildPromptCalibration(text, settings, Boolean(requestImage))
    let snapshot: ReferenceImage
    try { snapshot = captureThreeViewSnapshot(object) } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not capture 3D preview'); return
    }
    await runSpecRequest(
      { role: 'user', text: text || 'Refine look', image: snapshot, calibration: formatCalibrationSummary(requestCalibration, settings) },
      'refined',
      (signal) => requestSpec(text, settings, requestImage, requestCalibration, signal, { spec, snapshot }),
    )
  }
  const attach = async (file: File | undefined) => {
    if (!file) return
    try { setImage(await loadReferenceImage(file)) } catch { setNotice('Could not read that image') }
  }
  const exportAsset = async () => {
    try {
      if (format === 'glb') downloadBlob(await exportGlb(object), `${fileName}.glb`)
      else if (format === 'obj') downloadBlob(await exportObjZip(object, spec.palette, spec.name), `${fileName}.zip`)
      else downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), `${fileName}.asset.json`)
      setNotice(`${format.toUpperCase()} downloaded`)
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <main className="app">
      <header className="appbar">
        <div className="brand"><span className="brand-mark"><Icon src={icons.brand} size={18} /></span><span className="brand-name">forma</span><span className="brand-tag">STUDIO</span></div>
        <div className="breadcrumb"><Icon src={icons.folder} /><span>{spec.assetType === 'character' ? 'Unity characters' : 'Unity props'}</span><span>/</span><b>{spec.name}</b></div>
      </header>
      <CreatePanel
        messages={messages} busy={busy} canClearChat={canClearChat} prompt={prompt} image={image}
        settings={settings} calibration={calibration} targetBudget={targetBudget}
        showCalibratedPrompt={showCalibratedPrompt} promptInputRef={promptInputRef}
        onPromptChange={setPrompt} onToggleCalibratedPrompt={() => setShowCalibratedPrompt((open) => !open)}
        onAttach={attach} onClearImage={() => setImage(null)} onClearChat={clearChat} onGenerate={generate} onRefine={refineLook}
      />
      <section className="preview">
        <div className="preview-heading">
          <span className="title"><Icon src={icons.boxHeading} />{spec.name}<small className="mono">{fileName}.glb</small></span>
          <span className="tab">3D preview</span>
        </div>
        <Stage object={object} spec={spec} assetId={assetId} offset={asset.pivotOffset} triangles={triangles} budget={budget} materialLabel={materialLabel} busy={busy} partIndex={partIndex} onSelectPart={setPartIndex} onEditPart={editPart} />
        <SampleStrip assetType={settings.assetType} selected={selected} onSelect={chooseSample} />
      </section>
      <InspectorPanel
        spec={spec} settings={settings} calibration={calibration} triangles={triangles}
        budget={budget} overBudget={triangles > budget} partIndex={partIndex}
        format={format} bytes={bytes} onUpdate={update} onSelectPart={setPartIndex}
        onFormatChange={setFormat} onExport={exportAsset}
      />
      <footer className="statusbar mono">
        <span className="engine"><i className={busy ? 'busy' : ''} />{busy ? 'GENERATING' : 'ENGINE ONLINE'}<b>Gemini</b></span>
        <span role="status">{notice || 'Inspector calibrates preview & prompt · Your current asset stays intact'}</span>
        <span className="help"><Icon src={icons.keyboard} size={12} />⌘↵ Generate · R Reset view</span>
      </footer>
    </main>
  )
}
