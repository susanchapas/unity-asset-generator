import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Object3D } from 'three'
import { disposeObject, downloadBlob, exportGlb, exportObjZip, paintAsset, sanitizeFileName } from './export'
import { buildPromptCalibration } from './gemini/calibration'
import { requestSpec, RequestSpecError } from './gemini/client'
import { buildAsset } from './geometry'
import { defaultSettings, type GeneratedAsset, type ReferenceImage, type Settings } from './spec/contracts'
import type { AssemblySpec } from './spec/assembly'
import type { AssetSpec } from './spec/schema'
import { loadReferenceImage } from './ui/referenceImage'
import { samples, type SampleKey } from './ui/samples'
import { SampleStrip } from './ui/SampleStrip'
import { Sidebar, type Format, type Status } from './ui/Sidebar'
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

async function downloadAsset(format: Format, object: Object3D, spec: AssetSpec) {
  const fileName = sanitizeFileName(spec.name)
  if (format === 'glb') downloadBlob(await exportGlb(object), `${fileName}.glb`)
  else if (format === 'obj') downloadBlob(await exportObjZip(object, spec.palette, spec.name), `${fileName}.zip`)
  else downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), `${fileName}.asset.json`)
}

export default function App() {
  const [selected, setSelected] = useState<SampleKey | null>('tree')
  const [spec, setSpec] = useState<AssetSpec>(samples.tree)
  const [assembly, setAssembly] = useState<AssemblySpec | null>(null)
  const [assetId, setAssetId] = useState(0)
  const [partIndex, setPartIndex] = useState<number | null>(null)
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<ReferenceImage | null>(null)
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [status, setStatus] = useState<Status>(null)
  const [busy, setBusy] = useState(false)
  const [format, setFormat] = useState<Format>('glb')
  const promptInputRef = useRef<HTMLTextAreaElement>(null)
  const requestControllerRef = useRef<AbortController | null>(null)
  const requestSessionRef = useRef(0)

  const asset = useMemo(() => buildAsset(spec, settings), [spec, settings])
  const object = useMemo(() => paintAsset(asset, spec.palette, settings.materialMode), [asset, spec.palette, settings.materialMode])
  const bytes = useDebouncedGlbBytes(object)

  useEffect(() => () => asset.parts.forEach((p) => p.geometry.dispose()), [asset])
  useEffect(() => () => disposeObject(object), [object])
  useEffect(() => () => requestControllerRef.current?.abort(), [])

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings((current) => ({ ...current, [key]: value }))
  const loadSpec = (next: AssetSpec, nextAssembly: AssemblySpec | null = null) => {
    setSpec(next); setAssembly(nextAssembly); setPartIndex(null); setAssetId((n) => n + 1)
  }
  const chooseSample = (key: SampleKey) => {
    setSelected(key); loadSpec(samples[key], null); setStatus(null)
  }
  const editPart = (index: number, edit: PartEdit) => {
    setSpec((current) => ({ ...current, parts: current.parts.map((part, i) => (i === index ? { ...part, ...edit } : part)) }))
    setAssembly(null)
    setSelected(null)
  }
  const cancelRequest = () => {
    requestSessionRef.current += 1
    requestControllerRef.current?.abort()
    requestControllerRef.current = null
    setBusy(false)
    setStatus(null)
  }
  const clearPrompt = () => { setPrompt(''); setImage(null); setStatus(null); promptInputRef.current?.focus() }

  const runSpecRequest = async (run: (signal: AbortSignal) => Promise<GeneratedAsset>) => {
    const session = requestSessionRef.current
    const controller = new AbortController()
    requestControllerRef.current = controller
    setBusy(true); setStatus(null)
    try {
      const next = await run(controller.signal)
      if (requestSessionRef.current !== session || controller.signal.aborted) return
      loadSpec(next.spec, next.assembly); setSelected(null); setPrompt(''); setImage(null)
      setStatus({ text: `${next.spec.name} ready (${next.spec.parts.length} parts)`, attempts: next.attempts })
    } catch (e) {
      if (requestSessionRef.current !== session || controller.signal.aborted) return
      setStatus({
        text: e instanceof Error ? e.message : String(e),
        error: true,
        attempts: e instanceof RequestSpecError ? e.attempts : undefined,
      })
    } finally {
      if (requestControllerRef.current === controller) requestControllerRef.current = null
      if (requestSessionRef.current === session) setBusy(false)
    }
  }

  const generate = async (event?: FormEvent) => {
    event?.preventDefault()
    const text = prompt.trim()
    if (busy || (!text && !image)) return
    const requestImage = image ?? undefined
    const calibration = buildPromptCalibration(text, settings, Boolean(requestImage))
    await runSpecRequest((signal) => requestSpec(text, settings, requestImage, calibration, signal))
  }
  const refineLook = async () => {
    if (busy) return
    const text = prompt.trim()
    const requestImage = image ?? undefined
    const calibration = buildPromptCalibration(text, settings, Boolean(requestImage))
    let snapshot: ReferenceImage
    try { snapshot = captureThreeViewSnapshot(object) } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : 'Could not capture 3D preview', error: true }); return
    }
    await runSpecRequest((signal) =>
      requestSpec(text, settings, requestImage, calibration, signal, { spec, ...(assembly ? { assembly } : {}), snapshot }),
    )
  }
  const attach = async (file: File | undefined) => {
    if (!file) return
    try { setImage(await loadReferenceImage(file)) } catch { setStatus({ text: 'Could not read that image', error: true }) }
  }
  const exportAsset = async () => {
    try {
      await downloadAsset(format, object, spec)
      setStatus({ text: `${format.toUpperCase()} downloaded` })
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : String(e), error: true })
    }
  }

  return (
    <main className="app">
      <Sidebar
        spec={spec} settings={settings} triangles={asset.triangles} budget={asset.budget} partIndex={partIndex}
        prompt={prompt} image={image} busy={busy} status={status} format={format} bytes={bytes} promptInputRef={promptInputRef}
        onPromptChange={setPrompt} onAttach={attach} onClearImage={() => setImage(null)} onClearPrompt={clearPrompt}
        onCancel={cancelRequest} onGenerate={generate} onRefine={refineLook} onUpdate={update}
        onSelectPart={setPartIndex} onFormatChange={setFormat} onExport={exportAsset}
      />
      <section className="viewport">
        <Stage
          object={object} spec={spec} assetId={assetId} offset={asset.pivotOffset} triangles={asset.triangles} budget={asset.budget}
          busy={busy} partIndex={partIndex} onSelectPart={setPartIndex} onEditPart={editPart} onCancel={cancelRequest}
        />
        <SampleStrip selected={selected} onSelect={chooseSample} />
      </section>
    </main>
  )
}
