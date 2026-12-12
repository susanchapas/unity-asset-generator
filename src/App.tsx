import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { ContactShadows, Grid, OrbitControls, TransformControls } from '@react-three/drei'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import {
  Box3,
  EdgesGeometry,
  Euler,
  MathUtils,
  Matrix4,
  Mesh,
  Quaternion,
  Sphere,
  Vector3,
  type Group,
  type LineSegments,
  type MeshStandardMaterial,
  type Object3D,
  type PerspectiveCamera,
} from 'three'
import { getAppendageGroups, inferAppendage } from './editor/appendages'
import {
  addPaletteSwatch,
  applyPaletteStyleToSpec,
  assignPartsAppendage,
  assignPartsPaletteIndex,
  clearPartOverrides,
  getSelectionBoundsCenter,
  hasPartOverrides,
  normalizeHex,
  normalizeSelection,
  rangeSelectIndices,
  rotatePartsAroundPivot,
  scalePartsAroundPivot,
  setPartsColor,
  translateParts,
  toggleIndices,
  updatePaletteSwatch,
  updatePartsOverrides,
  updateSinglePartShape,
  updateSinglePartTransform,
  type PartTransformEdit,
  type Vec3,
} from './editor/specEdits'
import { downloadBlob, exportGlb, exportObjZip, paintAsset, sanitizeFileName, type PaintOptions } from './export'
import { buildPromptCalibration, formatCalibrationSummary } from './gemini/calibration'
import { requestSpec } from './gemini/client'
import { buildAsset } from './geometry'
import { assetSpecSchema, assetTypes, maxPartsByAssetType, type AssetSpec, type Part } from './spec/schema'
import { defaultSettings, getPlatformBudget, platformBudgets, type ReferenceImage, type Settings } from './spec/contracts'
import { formatBytes } from './ui/format'
import { NumInput, Vec3Row } from './ui/NumInput'
import { imageUrl, loadReferenceImage } from './ui/referenceImage'
import bear from './spec/samples/bear.json'
import crate from './spec/samples/crate.json'
import knight from './spec/samples/knight.json'
import lamp from './spec/samples/lamp.json'
import mug from './spec/samples/mug.json'
import mushroom from './spec/samples/mushroom.json'
import puppy from './spec/samples/puppy.json'
import robot from './spec/samples/robot.json'
import rock from './spec/samples/rock.json'
import tree from './spec/samples/tree.json'
import axesIcon from './assets/icons/axes.svg'
import boxHeadingIcon from './assets/icons/box-heading.svg'
import boxSmallIcon from './assets/icons/box-small.svg'
import boxToolIcon from './assets/icons/box-tool.svg'
import brandIcon from './assets/icons/brand-box.svg'
import checkIcon from './assets/icons/check-check.svg'
import chevronIcon from './assets/icons/chevron-category.svg'
import circleIcon from './assets/icons/circle.svg'
import cubeIcon from './assets/icons/cube.svg'
import downloadIcon from './assets/icons/download.svg'
import folderIcon from './assets/icons/folder.svg'
import gridIcon from './assets/icons/grid-3x3.svg'
import handIcon from './assets/icons/hand.svg'
import imageIcon from './assets/icons/image.svg'
import keyboardIcon from './assets/icons/keyboard.svg'
import loaderIcon from './assets/icons/loader.svg'
import loaderLimeIcon from './assets/icons/loader-lime.svg'
import networkIcon from './assets/icons/network.svg'
import orbitIcon from './assets/icons/orbit.svg'
import paletteIcon from './assets/icons/palette.svg'
import rotateIcon from './assets/icons/rotate-ccw.svg'
import scanIcon from './assets/icons/scan.svg'
import shapesIcon from './assets/icons/shapes.svg'
import shuffleIcon from './assets/icons/shuffle.svg'
import slidersIcon from './assets/icons/sliders-horizontal.svg'
import sparklesDarkIcon from './assets/icons/sparkles-dark.svg'
import sparklesIcon from './assets/icons/sparkles.svg'
import zoomInIcon from './assets/icons/zoom-in.svg'
import zoomOutIcon from './assets/icons/zoom-out.svg'

type SampleKey = 'mushroom' | 'crate' | 'mug' | 'tree' | 'lamp' | 'rock' | 'puppy' | 'bear' | 'knight' | 'robot'
const samples: Record<SampleKey, AssetSpec> = {
  mushroom: assetSpecSchema.parse(mushroom),
  crate: assetSpecSchema.parse(crate),
  mug: assetSpecSchema.parse(mug),
  tree: assetSpecSchema.parse(tree),
  lamp: assetSpecSchema.parse(lamp),
  rock: assetSpecSchema.parse(rock),
  puppy: assetSpecSchema.parse(puppy),
  bear: assetSpecSchema.parse(bear),
  knight: assetSpecSchema.parse(knight),
  robot: assetSpecSchema.parse(robot),
}

type Format = 'glb' | 'obj' | 'json'
const formats: Record<Format, string> = { glb: 'GLB', obj: 'OBJ', json: 'JSON' }
type Message = { role: 'user' | 'forma'; text: string; image?: ReferenceImage; calibration?: string; meta?: string; error?: boolean }
const views: Record<'home' | 'front' | 'side' | 'top', Vec3> = { home: [4.3, 3.3, 5.2], front: [0, 0, 1], side: [1, 0, 0], top: [0, 1, 0.001] }
type TransformMode = 'translate' | 'rotate' | 'scale'
const transformModes: [TransformMode, string][] = [['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']]
const modeKeys: Record<string, TransformMode> = { w: 'translate', e: 'rotate', r: 'scale' }
const primitives: Part['primitive'][] = ['box', 'sphere', 'capsule', 'cylinder', 'torus']
const paletteStyles: Settings['paletteStyle'][] = ['auto', 'warm', 'cool', 'pastel', 'muted']
const maxSeed = 2 ** 31 - 1
const MAX_HISTORY = 50
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
const partColorsOf = (spec: AssetSpec) => spec.parts.map((part) => spec.palette[part.paletteIndex] ?? '#ffffff')
const nowMs = () => performance.now()

type EditorSnapshot = {
  spec: AssetSpec
  settings: Settings
  basePartColors: string[]
  bakedAppendages: string[]
  bakeWholeSingle: boolean
}

function Icon({ src, size = 14 }: { src: string; size?: number }) {
  return <img src={src} width={size} height={size} alt="" />
}

type Controls = ComponentRef<typeof OrbitControls>

/** Frames the object once per mount; remount with a new key to refit. */
function Fit({ object, dir }: { object: Object3D; dir: Vec3 }) {
  const ready = useThree((state) => state.controls !== null)
  const get = useThree((state) => state.get)
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    const controls = get().controls as Controls
    const camera = controls.object as PerspectiveCamera
    const sphere = new Box3().setFromObject(object).getBoundingSphere(new Sphere())
    const distance = (sphere.radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.1
    camera.position.copy(sphere.center).addScaledVector(new Vector3(...dir).normalize(), distance)
    camera.near = distance / 100
    camera.far = distance * 100
    camera.updateProjectionMatrix()
    controls.target.copy(sphere.center)
    controls.update()
  }, [ready, get, object, dir])
  return null
}

type SelectionEditorProps = {
  object: Object3D
  spec: AssetSpec
  selectedIndices: number[]
  offset: Vec3
  mode: TransformMode
  onDraggingChange(dragging: boolean): void
  onCommitSingle(index: number, edit: PartTransformEdit): void
  onCommitGroup(deltaPos: Vec3, deltaEulerDeg: Vec3, scaleFactor: Vec3, pivotSpec: Vec3): void
}

/** Gizmo on single part, multi-selected parts, or baked appendage mesh. */
function SelectionEditor({
  object,
  spec,
  selectedIndices,
  offset,
  mode,
  onDraggingChange,
  onCommitSingle,
  onCommitGroup,
}: SelectionEditorProps) {
  const proxy = useRef<Group>(null!)
  const lineRefs = useRef<(LineSegments | null)[]>([])
  const startInv = useRef(new Matrix4())
  const startProxyPos = useRef(new Vector3())
  const startProxyQuat = useRef(new Quaternion())
  const initialMatrices = useRef<Matrix4[]>([])

  const selectedMeshes = useMemo(() => {
    const selectedSet = new Set(selectedIndices)
    return object.children.filter((child): child is Mesh => {
      if (!(child instanceof Mesh)) return false
      const indices = (child.userData.partIndices as number[] | undefined) ?? []
      return indices.some((idx) => selectedSet.has(idx))
    })
  }, [object, selectedIndices])

  const edges = useMemo(() => selectedMeshes.map((mesh) => new EdgesGeometry(mesh.geometry, 1)), [selectedMeshes])
  useEffect(() => () => edges.forEach((edge) => edge.dispose()), [edges])

  const isSingleUnbaked =
    selectedIndices.length === 1 && selectedMeshes.length === 1 && !selectedMeshes[0].userData.baked

  const pivotSpec = useMemo(() => {
    if (isSingleUnbaked) return [...spec.parts[selectedIndices[0]].position] as Vec3
    return getSelectionBoundsCenter(spec, selectedIndices)
  }, [isSingleUnbaked, spec, selectedIndices])

  const singlePart = isSingleUnbaked ? spec.parts[selectedIndices[0]] : null

  useLayoutEffect(() => {
    if (selectedMeshes.length === 0 || !proxy.current) return
    const p = proxy.current
    p.position.set(pivotSpec[0] + offset[0], pivotSpec[1] + offset[1], pivotSpec[2] + offset[2])
    if (singlePart) p.rotation.set(...(singlePart.rotation.map(MathUtils.degToRad) as Vec3), 'XYZ')
    else p.rotation.set(0, 0, 0, 'XYZ')
    p.scale.set(1, 1, 1)
    p.updateMatrix()

    startInv.current.copy(p.matrix).invert()
    startProxyPos.current.copy(p.position)
    startProxyQuat.current.copy(p.quaternion)

    const captured = selectedMeshes.map((mesh, i) => {
      mesh.matrixAutoUpdate = true
      mesh.updateMatrix()
      const mat = mesh.matrix.clone()
      const line = lineRefs.current[i]
      if (line) {
        line.matrixAutoUpdate = false
        line.matrix.copy(mat)
        line.matrixWorldNeedsUpdate = true
      }
      return mat
    })
    initialMatrices.current = captured

    return () => {
      selectedMeshes.forEach((mesh, i) => {
        mesh.matrixAutoUpdate = true
        const mat = captured[i]
        if (mat) {
          mesh.matrix.copy(mat)
          mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
          mesh.matrixWorldNeedsUpdate = true
        }
      })
    }
  }, [selectedMeshes, pivotSpec, offset, singlePart])

  if (selectedMeshes.length === 0) return null

  const follow = () => {
    const p = proxy.current
    if (!p) return
    p.updateMatrix()
    const delta = new Matrix4().multiplyMatrices(p.matrix, startInv.current)
    selectedMeshes.forEach((mesh, i) => {
      const base = initialMatrices.current[i]
      if (!base) return
      const next = new Matrix4().multiplyMatrices(delta, base)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(next)
      mesh.matrixWorldNeedsUpdate = true
      const line = lineRefs.current[i]
      if (line) {
        line.matrixAutoUpdate = false
        line.matrix.copy(next)
        line.matrixWorldNeedsUpdate = true
      }
    })
  }

  const commit = () => {
    setTimeout(() => onDraggingChange(false), 0)
    const p = proxy.current
    if (!p) return
    p.updateMatrix()
    const posMoved = p.position.distanceTo(startProxyPos.current) > 1e-4
    const rotMoved = p.quaternion.angleTo(startProxyQuat.current) > 1e-4
    const scaleMoved =
      Math.abs(p.scale.x - 1) > 1e-4 || Math.abs(p.scale.y - 1) > 1e-4 || Math.abs(p.scale.z - 1) > 1e-4
    if (!posMoved && !rotMoved && !scaleMoved) return

    const round = (v: number) => Math.round(v * 1000) / 1000
    if (singlePart) {
      onCommitSingle(selectedIndices[0], {
        position: p.position.toArray().map((v, i) => round(MathUtils.clamp(v - offset[i], -10, 10))) as Vec3,
        rotation: [p.rotation.x, p.rotation.y, p.rotation.z].map((r) => round(MathUtils.radToDeg(r))) as Vec3,
        size: singlePart.size.map((s, i) => round(MathUtils.clamp(s * Math.abs(p.scale.getComponent(i)), 0.01, 10))) as Vec3,
      })
      return
    }

    const deltaPos: Vec3 = [
      round(p.position.x - startProxyPos.current.x),
      round(p.position.y - startProxyPos.current.y),
      round(p.position.z - startProxyPos.current.z),
    ]
    const deltaEuler = new Euler().setFromQuaternion(p.quaternion, 'XYZ')
    const deltaEulerDeg: Vec3 = [
      round(MathUtils.radToDeg(deltaEuler.x)),
      round(MathUtils.radToDeg(deltaEuler.y)),
      round(MathUtils.radToDeg(deltaEuler.z)),
    ]
    const scaleFactor: Vec3 = [round(Math.abs(p.scale.x)), round(Math.abs(p.scale.y)), round(Math.abs(p.scale.z))]
    onCommitGroup(deltaPos, deltaEulerDeg, scaleFactor, pivotSpec)
  }

  return (
    <>
      <group ref={proxy} />
      {edges.map((geometry, i) => (
        <lineSegments
          key={selectedMeshes[i].uuid}
          ref={(el) => {
            lineRefs.current[i] = el
          }}
          geometry={geometry}
          matrixAutoUpdate={false}
          renderOrder={1}
        >
          <lineBasicMaterial color="#c3f76b" depthTest={false} transparent />
        </lineSegments>
      ))}
      <TransformControls
        object={proxy}
        mode={mode}
        space={isSingleUnbaked ? (mode === 'translate' ? 'world' : 'local') : 'world'}
        size={1.1}
        onMouseDown={() => onDraggingChange(true)}
        onObjectChange={follow}
        onMouseUp={commit}
      />
    </>
  )
}

type StageProps = {
  object: Object3D
  spec: AssetSpec
  assetId: number
  offset: Vec3
  triangles: number
  budget: number
  materialLabel: string
  busy: boolean
  selectedIndices: number[]
  mode: TransformMode
  onChangeMode(mode: TransformMode): void
  onPickMesh(indices: number[], additive: boolean): void
  onClearSelection(): void
  onSelectAll(): void
  onCommitSingle(index: number, edit: PartTransformEdit): void
  onCommitGroup(deltaPos: Vec3, deltaEulerDeg: Vec3, scaleFactor: Vec3, pivotSpec: Vec3): void
  onSetSelectionColor(hex: string): void
  onBakeSelected(): void
  onUnbakeSelected(): void
  onUndo(): void
  onRedo(): void
}

function Stage({
  object,
  spec,
  assetId,
  offset,
  triangles,
  budget,
  materialLabel,
  busy,
  selectedIndices,
  mode,
  onChangeMode,
  onPickMesh,
  onClearSelection,
  onSelectAll,
  onCommitSingle,
  onCommitGroup,
  onSetSelectionColor,
  onBakeSelected,
  onUnbakeSelected,
  onUndo,
  onRedo,
}: StageProps) {
  const controls = useRef<Controls>(null)
  const down = useRef({ x: 0, y: 0 })
  const gizmoDragging = useRef(false)
  const [pan, setPan] = useState(false)
  const [grid, setGrid] = useState(true)
  const [wireframe, setWireframe] = useState(false)
  const [spin, setSpin] = useState(false)
  const [view, setViewState] = useState({ dir: views.home, n: 0 })
  const [fittedId, setFittedId] = useState(assetId)
  const setView = (dir: Vec3) => setViewState((current) => ({ dir, n: current.n + 1 }))
  if (fittedId !== assetId) {
    setFittedId(assetId)
    setView(views.home)
  }

  const editing = selectedIndices.length > 0
  const meshCount = object.children.length
  const singlePart = selectedIndices.length === 1 ? spec.parts[selectedIndices[0]] : null
  const primaryColor = selectedIndices.length > 0 ? spec.palette[spec.parts[selectedIndices[0]].paletteIndex] ?? '#ffffff' : '#ffffff'
  const selectedMeshes = useMemo(() => {
    const selectedSet = new Set(selectedIndices)
    return object.children.filter((child): child is Mesh => {
      if (!(child instanceof Mesh)) return false
      const partIndices = (child.userData.partIndices as number[] | undefined) ?? []
      return partIndices.some((idx) => selectedSet.has(idx))
    })
  }, [object, selectedIndices])
  const allSelectedInOneBakedMesh = selectedMeshes.length === 1 && Boolean(selectedMeshes[0].userData.baked)

  const pick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 3 || gizmoDragging.current) return
    e.stopPropagation()
    const indices = (e.object.userData.partIndices as number[] | undefined) ?? [object.children.indexOf(e.object)]
    const additive = e.nativeEvent.shiftKey || e.nativeEvent.metaKey || e.nativeEvent.ctrlKey
    onPickMesh(indices, additive)
  }
  const miss = (e: MouseEvent) => {
    if (gizmoDragging.current) return
    if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 4) onClearSelection()
  }
  const zoom = (factor: number) => {
    const c = controls.current
    if (!c) return
    c.object.position.sub(c.target).multiplyScalar(factor).add(c.target)
    c.update()
  }

  useEffect(() => {
    object.traverse((o) => {
      if (o instanceof Mesh) [o.material].flat().forEach((m: MeshStandardMaterial) => { m.wireframe = wireframe })
    })
  }, [object, wireframe])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') {
          e.preventDefault()
          if (e.shiftKey) onRedo()
          else onUndo()
        } else if (key === 'a') {
          e.preventDefault()
          onSelectAll()
        }
        return
      }
      if (editing && key in modeKeys) onChangeMode(modeKeys[key])
      else if (key === 'r') setView(views.home)
      else if (key === 'escape') onClearSelection()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, onChangeMode, onClearSelection, onRedo, onSelectAll, onUndo])

  return (
    <div className="stage" onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY } }}>
      <Canvas camera={{ position: views.home, fov: 35 }} dpr={[1, 2]} onPointerMissed={miss}>
        <hemisphereLight args={['#fff9f0', '#b8c4dc', 1.15]} />
        <directionalLight position={[4, 6, 4]} intensity={1.65} color="#fff7eb" />
        <directionalLight position={[-4, 3, -3]} intensity={0.55} color="#d6e6ff" />
        <primitive object={object} onClick={pick} />
        {editing && (
          <SelectionEditor
            key={`${selectedIndices.join(',')}:${meshCount}`}
            object={object}
            spec={spec}
            selectedIndices={selectedIndices}
            offset={offset}
            mode={mode}
            onDraggingChange={(dragging) => {
              gizmoDragging.current = dragging
            }}
            onCommitSingle={onCommitSingle}
            onCommitGroup={onCommitGroup}
          />
        )}
        <ContactShadows position={[0, -0.01, 0]} opacity={0.45} scale={8} blur={2.2} far={3.5} />
        {grid && <Grid infiniteGrid cellSize={0.5} sectionSize={2.5} cellColor="#2f3537" sectionColor="#3f4648" fadeDistance={22} />}
        <OrbitControls ref={controls} makeDefault enablePan={pan} autoRotate={spin} />
        <Fit key={view.n} object={object} dir={view.dir} />
      </Canvas>
      <div className="shading floating">
        <span className="shading-mode"><Icon src={circleIcon} size={12} />{materialLabel}</span><i className="divider" />
        <button className={`tool sm${grid ? ' on' : ''}`} onClick={() => setGrid(!grid)} aria-label="Toggle grid" aria-pressed={grid}><Icon src={gridIcon} size={16} /></button>
        <button className={`tool sm${wireframe ? ' on' : ''}`} onClick={() => setWireframe(!wireframe)} aria-label="Toggle wireframe" aria-pressed={wireframe}><Icon src={boxToolIcon} size={16} /></button>
        <span className="muted">Wireframe</span>
      </div>
      <div className="tools floating">
        <button className={`tool${pan ? '' : ' on'}`} onClick={() => setPan(false)} aria-label="Orbit" aria-pressed={!pan}><Icon src={orbitIcon} size={16} /></button>
        <button className={`tool${pan ? ' on' : ''}`} onClick={() => setPan(true)} aria-label="Pan" aria-pressed={pan}><Icon src={handIcon} size={16} /></button>
        <button className="tool" onClick={() => zoom(0.8)} aria-label="Zoom in"><Icon src={zoomInIcon} size={16} /></button>
        <button className="tool" onClick={() => zoom(1.25)} aria-label="Zoom out"><Icon src={zoomOutIcon} size={16} /></button>
        <i className="tool-divider" />
        <button className="tool" onClick={() => setView(views.home)} aria-label="Reset view"><Icon src={scanIcon} size={16} /></button>
        <button className={`tool${spin ? ' on' : ''}`} onClick={() => setSpin(!spin)} aria-label="Turntable" aria-pressed={spin}><Icon src={rotateIcon} size={16} /></button>
      </div>
      <div className="orientation">
        <Icon src={cubeIcon} size={46} />
        <div>{(['front', 'side', 'top'] as const).map((v) => <button key={v} onClick={() => setView(views[v])}>{v}</button>)}</div>
      </div>
      <div className="mesh-stats">
        <b className={triangles > budget ? 'bad' : ''}>{triangles.toLocaleString()} tris</b>
        <span>
          {meshCount !== spec.parts.length ? `${meshCount} baked · ${spec.parts.length} parts` : `${spec.parts.length} parts`} · {spec.palette.length} colors
        </span>
      </div>
      <div className="overlay-bottom">
        {busy && (
          <div className="progress floating">
            <div className="progress-summary"><img className="spin" src={loaderIcon} width={14} height={14} alt="" /><b>Generating asset</b><span>Gemini</span></div>
            <div className="progress-track"><i /></div>
            <small>Keep exploring the current asset while the next one generates.</small>
          </div>
        )}
        {editing && (
          <div className="edit-bar floating">
            {singlePart ? (
              <>
                <b>{singlePart.name}</b>
                <small className="mono">{singlePart.primitive}</small>
              </>
            ) : (
              <>
                <b>{selectedIndices.length} parts</b>
                <small className="mono">MULTI-SELECT</small>
              </>
            )}
            <label className="mini-color" title="Customize selected color">
              <input type="color" value={primaryColor} aria-label="Selected piece color" onChange={(e) => onSetSelectionColor(e.target.value)} />
            </label>
            <div className="segmented">
              {transformModes.map(([id, label]) => (
                <button key={id} className={mode === id ? 'active' : ''} onClick={() => onChangeMode(id)}>{label}</button>
              ))}
            </div>
            {selectedIndices.length > 1 && !allSelectedInOneBakedMesh && (
              <button type="button" className="bar-action" onClick={onBakeSelected} title="Group and bake selected parts into one mesh">
                Bake group
              </button>
            )}
            {allSelectedInOneBakedMesh && (
              <button type="button" className="bar-action" onClick={onUnbakeSelected} title="Unbake back to individual pieces">
                Unbake
              </button>
            )}
            <button className="done" onClick={onClearSelection}>Done</button>
          </div>
        )}
      </div>
      <div className="nav-hints">
        {(editing
          ? ['W  Move', 'E  Rotate', 'R  Scale', '⇧CLICK  Multi-select', 'ESC  Done']
          : ['CLICK  Select', '⇧CLICK  Multi-select', 'DRAG  Orbit', 'R  Reset view']
        ).map((hint) => (
          <span key={hint}>{hint}</span>
        ))}
      </div>
      <div className="axis"><img src={axesIcon} width={34} height={30} alt="" /><span>Y</span></div>
    </div>
  )
}

function Category({ icon, title, summary, bad, open, children }: { icon: string; title: string; summary: string; bad?: boolean; open?: boolean; children: ReactNode }) {
  return (
    <details className="category" open={open}>
      <summary><Icon src={icon} />{title}<span className={bad ? 'bad' : ''}>{summary}<Icon src={chevronIcon} size={12} /></span></summary>
      <div className="category-body">{children}</div>
    </details>
  )
}

function Slider({
  label,
  value,
  mixed,
  overridden,
  onChange,
}: {
  label: string
  value: number
  mixed?: boolean
  overridden?: boolean
  onChange(value: number): void
}) {
  return (
    <label className="param">
      <span>
        {label}
        {overridden && <em className="override-dot" title="Custom piece value" />}
      </span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        style={{ '--v': `${value * 100}%` } as CSSProperties}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <output title={mixed ? 'Mixed values across selection' : undefined}>
        {Math.round(value * 100)}
        {mixed ? '~' : ''}
      </output>
    </label>
  )
}

function Selector({ label, children }: { label: string; children: ReactNode }) {
  return <label className="param"><span>{label}</span>{children}</label>
}

export default function App() {
  const [selected, setSelected] = useState<SampleKey | null>('mushroom')
  const [spec, setSpec] = useState<AssetSpec>(samples.mushroom)
  const [basePartColors, setBasePartColors] = useState<string[]>(() => partColorsOf(samples.mushroom))
  const [assetId, setAssetId] = useState(0)
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])
  const [lastClickedPart, setLastClickedPart] = useState<number | null>(null)
  const [transformMode, setTransformMode] = useState<TransformMode>('translate')
  const [bakedAppendages, setBakedAppendages] = useState<string[]>([])
  const [bakeWholeSingle, setBakeWholeSingle] = useState(false)
  const [groupDraft, setGroupDraft] = useState<{ key: string; value: string } | null>(null)
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  const [groupRotateDraft, setGroupRotateDraft] = useState<Vec3>([0, 0, 0])
  const [groupScaleDraft, setGroupScaleDraft] = useState<Vec3>([1, 1, 1])

  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<ReferenceImage | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [showCalibratedPrompt, setShowCalibratedPrompt] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [format, setFormat] = useState<Format>('glb')
  const [glbSize, setGlbSize] = useState<{ object: Object3D; bytes: number } | null>(null)

  const [past, setPast] = useState<EditorSnapshot[]>([])
  const [future, setFuture] = useState<EditorSnapshot[]>([])
  const lastHistoryMeta = useRef<{ key: string; at: number } | null>(null)

  const promptInputRef = useRef<HTMLTextAreaElement>(null)
  const requestControllerRef = useRef<AbortController | null>(null)
  const chatSessionRef = useRef(0)

  const currentSnapshot = useCallback(
    (): EditorSnapshot => ({
      spec,
      settings,
      basePartColors,
      bakedAppendages,
      bakeWholeSingle,
    }),
    [spec, settings, basePartColors, bakedAppendages, bakeWholeSingle],
  )

  const pushHistory = useCallback(
    (coalesceKey?: string) => {
      const now = Date.now()
      const prevMeta = lastHistoryMeta.current
      if (coalesceKey && prevMeta && prevMeta.key === coalesceKey && now - prevMeta.at < 600) {
        lastHistoryMeta.current = { key: coalesceKey, at: now }
        return
      }
      lastHistoryMeta.current = coalesceKey ? { key: coalesceKey, at: now } : null
      const snap = currentSnapshot()
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), snap])
      setFuture([])
    },
    [currentSnapshot],
  )

  const applySnapshot = useCallback((snap: EditorSnapshot) => {
    setSpec(snap.spec)
    setSettings(snap.settings)
    setBasePartColors(snap.basePartColors)
    setBakedAppendages(snap.bakedAppendages)
    setBakeWholeSingle(snap.bakeWholeSingle)
    setSelectedIndices((curr) => normalizeSelection(curr, snap.spec.parts.length))
  }, [])

  const undo = useCallback(() => {
    if (past.length === 0) return
    const previous = past[past.length - 1]
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [currentSnapshot(), ...f.slice(0, MAX_HISTORY - 1)])
    applySnapshot(previous)
    lastHistoryMeta.current = null
    setNotice('Undid last change')
  }, [applySnapshot, currentSnapshot, past])

  const redo = useCallback(() => {
    if (future.length === 0) return
    const next = future[0]
    setFuture((f) => f.slice(1))
    setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), currentSnapshot()])
    applySnapshot(next)
    lastHistoryMeta.current = null
    setNotice('Redid change')
  }, [applySnapshot, currentSnapshot, future])

  const paintOptions = useMemo<PaintOptions | undefined>(() => {
    if (bakeWholeSingle) return { bake: 'single' }
    if (bakedAppendages.length > 0) return { bake: bakedAppendages }
    return undefined
  }, [bakeWholeSingle, bakedAppendages])

  const canClearChat = busy || messages.length > 0 || prompt.length > 0 || image !== null
  const asset = useMemo(() => buildAsset(spec, settings), [spec, settings])
  const object = useMemo(
    () => paintAsset(asset, spec.palette, settings.materialMode, paintOptions),
    [asset, spec.palette, settings.materialMode, paintOptions],
  )
  const calibration = useMemo(() => buildPromptCalibration(prompt, settings, Boolean(image)), [prompt, settings, image])
  const appendageGroups = useMemo(() => getAppendageGroups(spec), [spec])
  const { triangles, budget } = asset
  const targetBudget = getPlatformBudget(settings.platform, settings.assetType)
  const visibleSampleKeys = (Object.keys(samples) as SampleKey[]).filter((key) => samples[key].assetType === settings.assetType)
  const overBudget = triangles > budget
  const fileName = sanitizeFileName(spec.name)
  const bytes = glbSize?.object === object ? glbSize.bytes : null
  const materialLabel = settings.materialMode === 'texture' ? 'Palette texture' : 'Vertex color'
  const meshCount = object.children.length

  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices])
  const hasSelection = selectedIndices.length > 0
  const singleIndex = selectedIndices.length === 1 ? selectedIndices[0] : null
  const singlePart = singleIndex !== null ? spec.parts[singleIndex] : null
  const selectionCenter = useMemo(() => getSelectionBoundsCenter(spec, selectedIndices), [spec, selectedIndices])
  const selectedColors = useMemo(
    () => new Set(selectedIndices.map((idx) => spec.palette[spec.parts[idx].paletteIndex] ?? '#ffffff')),
    [selectedIndices, spec],
  )
  const selectedPaletteSlots = useMemo(
    () => new Set(selectedIndices.map((idx) => spec.parts[idx].paletteIndex)),
    [selectedIndices, spec],
  )
  const activePieceColor = selectedIndices.length > 0 ? spec.palette[spec.parts[selectedIndices[0]].paletteIndex] ?? '#ffffff' : '#ffffff'
  const selectionHasOverrides = useMemo(
    () => (hasSelection ? selectedIndices.some((i) => hasPartOverrides(spec.parts[i])) : spec.parts.some(hasPartOverrides)),
    [hasSelection, selectedIndices, spec.parts],
  )
  const selectionKey = selectedIndices.join(',')
  const suggestedGroupName = useMemo(() => {
    if (singlePart) return inferAppendage(singlePart, spec)
    if (selectedIndices.length > 1) {
      const names = new Set(selectedIndices.map((idx) => inferAppendage(spec.parts[idx], spec)))
      return names.size === 1 ? [...names][0] : ''
    }
    return ''
  }, [selectedIndices, singlePart, spec])
  const effectiveGroupName = groupDraft?.key === selectionKey ? groupDraft.value : suggestedGroupName

  useEffect(() => {
    exportGlb(object).then((blob) => setGlbSize({ object, bytes: blob.size }), () => {})
  }, [object])

  useEffect(() => () => requestControllerRef.current?.abort(), [])

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((current) => ({ ...current, [key]: value }))

  const loadSpec = (next: AssetSpec) => {
    setSpec(next)
    setBasePartColors(partColorsOf(next))
    setSelectedIndices([])
    setLastClickedPart(null)
    setBakedAppendages([])
    setBakeWholeSingle(false)
    setPast([])
    setFuture([])
    lastHistoryMeta.current = null
    setAssetId((n) => n + 1)
  }

  const chooseSample = (key: SampleKey) => {
    setSelected(key)
    loadSpec(samples[key])
    update('assetType', samples[key].assetType)
    setNotice('')
  }

  const readEffectiveNumber = (key: 'detail' | 'roundness' | 'jitter' | 'seed'): { value: number; mixed: boolean; overridden: boolean } => {
    const globalVal = settings[key]
    if (!hasSelection) {
      const anyOverridden = spec.parts.some((p) => p[key] !== undefined)
      return { value: globalVal, mixed: anyOverridden, overridden: anyOverridden }
    }
    const values = selectedIndices.map((idx) => spec.parts[idx][key] ?? globalVal)
    const overridden = selectedIndices.some((idx) => spec.parts[idx][key] !== undefined)
    const first = values[0]
    const mixed = values.some((v) => Math.abs(v - first) > 1e-4)
    const avg = values.reduce((sum, v) => sum + v, 0) / values.length
    return { value: avg, mixed, overridden }
  }

  const editSlider = (key: 'detail' | 'roundness' | 'jitter', value: number) => {
    pushHistory(`slider:${key}:${hasSelection ? selectedIndices.join(',') : 'all'}`)
    if (hasSelection) {
      setSpec((curr) => updatePartsOverrides(curr, selectedIndices, { [key]: value }))
      setSelected(null)
    } else {
      update(key, value)
      setSpec((curr) => updatePartsOverrides(curr, null, { [key]: undefined }))
    }
  }

  const editSeed = (seedValue: number) => {
    const clamped = Math.min(maxSeed, Math.max(0, Math.trunc(seedValue)))
    if (!Number.isFinite(clamped)) return
    pushHistory(`seed:${hasSelection ? selectedIndices.join(',') : 'all'}`)
    if (hasSelection) {
      setSpec((curr) => updatePartsOverrides(curr, selectedIndices, { seed: clamped }))
      setSelected(null)
    } else {
      update('seed', clamped)
      setSpec((curr) => updatePartsOverrides(curr, null, { seed: undefined }))
    }
  }

  const changeAssetType = (type: Settings['assetType']) => {
    pushHistory('assetType')
    update('assetType', type)
    if (spec.parts.length <= maxPartsByAssetType[type]) {
      setSpec((curr) => ({ ...curr, assetType: type }))
      setSelected(null)
      setNotice(`Asset type set to ${type}`)
    } else {
      setNotice(`Next prompt set to ${type} (current asset has ${spec.parts.length} > ${maxPartsByAssetType[type]} parts)`)
    }
  }

  const changePaletteStyle = (style: Settings['paletteStyle']) => {
    pushHistory('paletteStyle')
    update('paletteStyle', style)
    const result = applyPaletteStyleToSpec(spec, basePartColors, style, hasSelection ? selectedIndices : null)
    setSpec(result.spec)
    setSelected(null)
    setNotice(result.warning ?? (hasSelection ? `Applied ${style} style to ${selectedIndices.length} part(s)` : `Applied ${style} palette style`))
  }

  const setSelectedColor = (hex: string) => {
    const normalized = normalizeHex(hex)
    if (!normalized || selectedIndices.length === 0) return
    pushHistory(`color:${selectedIndices.join(',')}`)
    const result = setPartsColor(spec, selectedIndices, normalized)
    setSpec(result.spec)
    if (!result.warning) {
      const sel = new Set(selectedIndices)
      setBasePartColors((curr) => curr.map((c, i) => (sel.has(i) ? normalized : c)))
      setSelected(null)
      setNotice('')
    } else {
      setNotice(result.warning)
    }
  }

  const assignSwatchToSelection = (paletteIndex: number) => {
    if (selectedIndices.length === 0) return
    pushHistory()
    const nextColor = spec.palette[paletteIndex] ?? '#ffffff'
    setSpec((curr) => assignPartsPaletteIndex(curr, selectedIndices, paletteIndex))
    const sel = new Set(selectedIndices)
    setBasePartColors((curr) => curr.map((c, i) => (sel.has(i) ? nextColor : c)))
    setSelected(null)
  }

  const editPaletteSwatch = (paletteIndex: number, hex: string) => {
    const normalized = normalizeHex(hex)
    if (!normalized) return
    pushHistory(`swatch:${paletteIndex}`)
    const next = updatePaletteSwatch(spec, paletteIndex, normalized)
    setSpec(next)
    setBasePartColors((base) => base.map((c, i) => (next.parts[i].paletteIndex === paletteIndex ? normalized : c)))
    setSelected(null)
  }

  const addAndApplySwatch = (hex: string) => {
    const normalized = normalizeHex(hex)
    if (!normalized) return
    pushHistory()
    const added = addPaletteSwatch(spec, normalized)
    if (added.warning) {
      setNotice(added.warning)
      return
    }
    let nextSpec = added.spec
    if (hasSelection) {
      nextSpec = assignPartsPaletteIndex(nextSpec, selectedIndices, added.index)
      const sel = new Set(selectedIndices)
      setBasePartColors((curr) => curr.map((c, i) => (sel.has(i) ? normalized : c)))
    }
    setSpec(nextSpec)
    setSelected(null)
    setNotice(`Added color ${normalized}`)
  }

  const commitSingleTransform = (index: number, edit: PartTransformEdit) => {
    pushHistory(`transform:${index}`)
    setSpec((curr) => updateSinglePartTransform(curr, index, edit))
    setSelected(null)
  }

  const commitGroupTransform = (deltaPos: Vec3, deltaEulerDeg: Vec3, scaleFactor: Vec3, pivotSpec: Vec3, indices = selectedIndices) => {
    if (indices.length === 0) return
    pushHistory(`groupTransform:${indices.join(',')}`)
    setSpec((curr) => {
      let next = curr
      if (deltaPos.some((v) => Math.abs(v) > 1e-4)) next = translateParts(next, indices, deltaPos)
      if (deltaEulerDeg.some((v) => Math.abs(v) > 1e-4)) next = rotatePartsAroundPivot(next, indices, deltaEulerDeg, pivotSpec)
      if (scaleFactor.some((v) => Math.abs(v - 1) > 1e-4)) next = scalePartsAroundPivot(next, indices, scaleFactor, pivotSpec)
      return next
    })
    setSelected(null)
  }

  const allIndices = useMemo(() => spec.parts.map((_, i) => i), [spec.parts])

  const resetOverrides = () => {
    pushHistory()
    if (hasSelection) {
      setSpec((curr) => clearPartOverrides(curr, selectedIndices))
      setNotice(`Cleared custom overrides on ${selectedIndices.length} part(s)`)
    } else {
      setSpec((curr) => clearPartOverrides(curr, null))
      setNotice('Cleared all custom piece overrides')
    }
    setSelected(null)
  }

  const orderedPartIndices = useMemo(() => appendageGroups.flatMap((g) => g.partIndices), [appendageGroups])

  const handlePickMesh = useCallback(
    (indices: number[], additive: boolean) => {
      const valid = normalizeSelection(indices, spec.parts.length)
      if (valid.length === 0) return
      if (additive) {
        setSelectedIndices((curr) => toggleIndices(curr, valid))
      } else {
        setSelectedIndices(valid)
      }
      setLastClickedPart(valid[0])
    },
    [spec.parts.length],
  )

  const handlePartRowClick = (partIndex: number, e: ReactMouseEvent) => {
    if (e.shiftKey && lastClickedPart !== null) {
      const range = rangeSelectIndices(orderedPartIndices, lastClickedPart, partIndex)
      setSelectedIndices((curr) => (e.metaKey || e.ctrlKey ? normalizeSelection([...curr, ...range], spec.parts.length) : range))
      return
    }
    if (e.metaKey || e.ctrlKey) {
      setSelectedIndices((curr) => toggleIndices(curr, [partIndex]))
      setLastClickedPart(partIndex)
      return
    }
    if (selectedIndices.length === 1 && selectedIndices[0] === partIndex) {
      setSelectedIndices([])
      setLastClickedPart(null)
    } else {
      setSelectedIndices([partIndex])
      setLastClickedPart(partIndex)
    }
  }

  const handleAppendageClick = (partIndices: number[], e: ReactMouseEvent) => {
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      setSelectedIndices((curr) => toggleIndices(curr, partIndices))
    } else {
      const allSelected = partIndices.every((idx) => selectedSet.has(idx)) && selectedIndices.length === partIndices.length
      setSelectedIndices(allSelected ? [] : normalizeSelection(partIndices, spec.parts.length))
    }
    if (partIndices.length > 0) setLastClickedPart(partIndices[0])
  }

  const toggleBakeAppendage = (name: string) => {
    pushHistory()
    setBakeWholeSingle(false)
    setBakedAppendages((curr) => (curr.includes(name) ? curr.filter((n) => n !== name) : [...curr, name]))
  }

  const allAppendageNames = useMemo(() => appendageGroups.map((g) => g.name), [appendageGroups])
  const allAppendagesBaked =
    !bakeWholeSingle && allAppendageNames.length > 0 && allAppendageNames.every((name) => bakedAppendages.includes(name))

  const toggleBakeAllAppendages = () => {
    pushHistory()
    setBakeWholeSingle(false)
    if (allAppendagesBaked) {
      setBakedAppendages([])
      setNotice('Unbaked all appendages back to editable pieces')
    } else {
      setBakedAppendages(allAppendageNames)
      setNotice(`Baked ${allAppendageNames.length} appendages into single meshes`)
    }
  }

  const toggleBakeWholeSingle = () => {
    pushHistory()
    const next = !bakeWholeSingle
    setBakeWholeSingle(next)
    setNotice(next ? `Baked entire ${spec.name} into 1 mesh` : 'Unbaked whole-asset mesh')
  }

  const assignGroup = (andBake: boolean) => {
    if (selectedIndices.length === 0) return
    const targetName = effectiveGroupName.trim() || `Group_${appendageGroups.length + 1}`
    pushHistory()
    setSpec((curr) => assignPartsAppendage(curr, selectedIndices, targetName))
    setGroupDraft(null)
    setSelected(null)
    if (andBake) {
      setBakeWholeSingle(false)
      setBakedAppendages((curr) => (curr.includes(targetName) ? curr : [...curr, targetName]))
      setNotice(`Grouped & baked ${selectedIndices.length} part(s) into "${targetName}"`)
    } else {
      setNotice(`Assigned ${selectedIndices.length} part(s) to "${targetName}"`)
    }
  }

  const bakeSelectedNow = () => {
    if (selectedIndices.length < 2) return
    const names = new Set(selectedIndices.map((idx) => inferAppendage(spec.parts[idx], spec)))
    const name = names.size === 1 ? [...names][0] : effectiveGroupName.trim() || `Group_${appendageGroups.length + 1}`
    pushHistory()
    setSpec((curr) => assignPartsAppendage(curr, selectedIndices, name))
    setGroupDraft(null)
    setBakeWholeSingle(false)
    setBakedAppendages((curr) => (curr.includes(name) ? curr : [...curr, name]))
    setSelected(null)
    setNotice(`Baked ${selectedIndices.length} part(s) into "${name}"`)
  }

  const unbakeSelectedNow = () => {
    pushHistory()
    if (bakeWholeSingle) {
      setBakeWholeSingle(false)
      setNotice('Unbaked whole-asset mesh')
      return
    }
    const selectedAppendages = new Set(selectedIndices.map((idx) => inferAppendage(spec.parts[idx], spec)))
    setBakedAppendages((curr) => curr.filter((name) => !selectedAppendages.has(name)))
    setNotice('Unbaked selected appendage')
  }

  const clearChat = () => {
    chatSessionRef.current += 1
    requestControllerRef.current?.abort()
    requestControllerRef.current = null
    setBusy(false)
    setMessages([])
    setPrompt('')
    setImage(null)
    setNotice('Started a new chat')
    promptInputRef.current?.focus()
  }

  const generate = async (event?: FormEvent) => {
    event?.preventDefault()
    const text = prompt.trim()
    if (busy || (!text && !image)) return
    const started = nowMs()
    const session = chatSessionRef.current
    const controller = new AbortController()
    requestControllerRef.current = controller
    const requestImage = image ?? undefined
    const requestCalibration = buildPromptCalibration(text, settings, Boolean(requestImage))
    setBusy(true)
    setPrompt('')
    setImage(null)
    setNotice('')
    setMessages((current) => [
      ...current,
      { role: 'user', text, image: requestImage, calibration: formatCalibrationSummary(requestCalibration, settings) },
    ])
    try {
      const next = await requestSpec(text, settings, requestImage, requestCalibration, controller.signal)
      if (chatSessionRef.current !== session || controller.signal.aborted) return
      loadSpec(next)
      setSelected(null)
      setMessages((current) => [
        ...current,
        {
          role: 'forma',
          text: `${next.name} is ready: ${next.parts.length} parts, ${next.palette.length} colors.`,
          meta: `created · ${Math.round((nowMs() - started) / 1000)}s`,
        },
      ])
    } catch (e) {
      if (chatSessionRef.current !== session || controller.signal.aborted) return
      setMessages((current) => [...current, { role: 'forma', text: e instanceof Error ? e.message : String(e), error: true }])
    } finally {
      if (requestControllerRef.current === controller) requestControllerRef.current = null
      if (chatSessionRef.current === session) setBusy(false)
    }
  }

  const attach = async (file: File | undefined) => {
    if (!file) return
    try {
      setImage(await loadReferenceImage(file))
    } catch {
      setNotice('Could not read that image')
    }
  }

  const exportAsset = async () => {
    try {
      if (format === 'glb') downloadBlob(await exportGlb(object), `${fileName}.glb`)
      else if (format === 'obj') downloadBlob(await exportObjZip(object, spec.palette, spec.name), `${fileName}.zip`)
      else downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), `${fileName}.asset.json`)
      setNotice(`${formats[format]} downloaded (${meshCount} ${meshCount === 1 ? 'mesh' : 'meshes'})`)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e))
    }
  }

  const detailState = readEffectiveNumber('detail')
  const roundnessState = readEffectiveNumber('roundness')
  const jitterState = readEffectiveNumber('jitter')
  const seedState = readEffectiveNumber('seed')

  return (
    <main className="app">
      <header className="appbar">
        <div className="brand"><span className="brand-mark"><Icon src={brandIcon} size={18} /></span><span className="brand-name">forma</span><span className="brand-tag">STUDIO</span></div>
        <div className="breadcrumb"><Icon src={folderIcon} /><span>{spec.assetType === 'character' ? 'Unity characters' : 'Unity props'}</span><span>/</span><b>{spec.name}</b></div>
      </header>

      <aside className="panel create">
        <div className="panel-heading">
          <span className="title"><Icon src={sparklesIcon} />Create</span>
          <button
            type="button"
            className="panel-action"
            onClick={clearChat}
            disabled={!canClearChat}
            aria-label="Clear prompt and start a new chat"
            title="Clear prompt and start a new chat"
          >
            <Icon src={rotateIcon} size={11} />
            Clear prompt
          </button>
        </div>
        <div className="conversation">
          <div className="session"><span>SESSION · {messages.filter((m) => m.role === 'user').length} PROMPTS</span></div>
          {messages.length === 0 && <div className="message forma"><span className="author"><Icon src={boxSmallIcon} size={12} />Forma</span><p>Describe a game-ready prop or character and I will build a low-poly mesh for Unity. Pick a sample below the preview to start from one.</p></div>}
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="message"><span className="author">You</span><div className="bubble">{m.image && <img className="reference" src={imageUrl(m.image)} alt="Reference" />}{m.text && <p>{m.text}</p>}</div>{m.calibration && <span className="receipt calibration-receipt">{m.calibration}</span>}</div>
            ) : (
              <div key={i} className="message forma"><span className="author"><Icon src={boxSmallIcon} size={12} />Forma</span><p className={m.error ? 'bad' : ''}>{m.text}</p>{m.meta && <span className="receipt"><Icon src={checkIcon} size={12} />{m.meta}</span>}</div>
            ),
          )}
          {busy && <div className="activity"><img className="spin" src={loaderLimeIcon} width={13} height={13} alt="" />Generating your asset…</div>}
        </div>
        <form className="composer" onSubmit={generate}>
          <div className="calibration">
            <div className="calibration-head">
              <span className="calibration-title"><Icon src={slidersIcon} size={11} />Inspector calibration</span>
              <div className="calibration-actions">
                <span className="mono">{targetBudget.toLocaleString()} TRIS</span>
                <button
                  type="button"
                  className="calibration-toggle mono"
                  aria-expanded={showCalibratedPrompt}
                  onClick={() => setShowCalibratedPrompt((open) => !open)}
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
            {image && <div className="attachment"><img src={imageUrl(image)} alt="Reference" /><button type="button" onClick={() => setImage(null)} aria-label="Remove reference image">×</button></div>}
            <textarea ref={promptInputRef} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) generate() }} aria-label="Asset prompt" placeholder={image ? `Describe the ${settings.assetType} in the image (optional)…` : `Describe a game-ready ${settings.assetType}…`} />
            <div className="prompt-actions">
              <label className="icon-button" aria-label="Attach reference image" title="Attach reference image"><Icon src={imageIcon} size={14} /><input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { attach(e.target.files?.[0]); e.target.value = '' }} /></label>
              <span className="mono">⌘ ↵</span>
            </div>
          </div>
          <button type="submit" className="primary" disabled={busy || (!prompt.trim() && !image)}><Icon src={sparklesDarkIcon} size={16} />{busy ? 'Generating…' : 'Generate asset'}</button>
          <div className="cost mono"><span>Calibrated via inspector</span><span>{maxPartsByAssetType[settings.assetType]} max parts</span></div>
        </form>
      </aside>

      <section className="preview">
        <div className="preview-heading">
          <span className="title"><Icon src={boxHeadingIcon} />{spec.name}<small className="mono">{fileName}.glb</small></span>
          <span className="tab">3D preview</span>
        </div>
        <Stage
          object={object}
          spec={spec}
          assetId={assetId}
          offset={asset.pivotOffset}
          triangles={triangles}
          budget={budget}
          materialLabel={materialLabel}
          busy={busy}
          selectedIndices={selectedIndices}
          mode={transformMode}
          onChangeMode={setTransformMode}
          onPickMesh={handlePickMesh}
          onClearSelection={() => setSelectedIndices([])}
          onSelectAll={() => setSelectedIndices(allIndices)}
          onCommitSingle={commitSingleTransform}
          onCommitGroup={(dp, dr, ds, pivot) => commitGroupTransform(dp, dr, ds, pivot)}
          onSetSelectionColor={setSelectedColor}
          onBakeSelected={bakeSelectedNow}
          onUnbakeSelected={unbakeSelectedNow}
          onUndo={undo}
          onRedo={redo}
        />
        <div className="samples">
          <div className="samples-heading"><b>{settings.assetType === 'character' ? 'Character samples' : 'Prop samples'}</b><span className="mono">{String(visibleSampleKeys.length).padStart(2, '0')}</span></div>
          <div className="sample-row">
            {visibleSampleKeys.map((key) => {
              const sample = samples[key]
              return (
                <button key={key} className={`sample${selected === key ? ' current' : ''}`} onClick={() => chooseSample(key)}>
                  <span className="thumb">{sample.palette.slice(0, 4).map((color, idx) => <i key={`${color}-${idx}`} style={{ background: color }} />)}</span>
                  <span className="sample-details"><span className="mono">{sample.parts.length} PARTS{selected === key && <small>LOADED</small>}</span><b>{sample.name}</b><small className="mono">{sample.palette.length} colors · {sample.pivot}</small></span>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      <aside className="panel inspector">
        <div className="panel-heading">
          <span className="title">Asset inspector</span>
          <div className="history-actions">
            <button type="button" className="panel-action" onClick={undo} disabled={past.length === 0} title="Undo (⌘Z)" aria-label="Undo">Undo</button>
            <button type="button" className="panel-action" onClick={redo} disabled={future.length === 0} title="Redo (⇧⌘Z)" aria-label="Redo">Redo</button>
            <span className="mono">{settings.platform.toUpperCase()}</span>
          </div>
        </div>

        <div className="scope-bar">
          <div className="scope-info">
            <span className={`scope-pill mono${hasSelection ? ' piece' : ''}`}>{hasSelection ? (singlePart ? 'PIECE' : 'MULTI') : 'WHOLE'}</span>
            <b>{singlePart ? singlePart.name : hasSelection ? `${selectedIndices.length} pieces selected` : `Whole asset (${spec.parts.length} parts)`}</b>
          </div>
          <div className="scope-actions">
            {selectionHasOverrides && (
              <button type="button" className="link-btn mono" onClick={resetOverrides} title="Revert custom piece settings to global inspector values">
                Reset
              </button>
            )}
            {hasSelection && (
              <button type="button" className="link-btn mono" onClick={() => setSelectedIndices([])}>
                Whole asset
              </button>
            )}
          </div>
        </div>

        <div className="inspector-scroll">
          <div className="asset-type">
            <span className="mono">ASSET TYPE</span>
            <div className="segmented">
              {assetTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  className={settings.assetType === type ? 'active' : ''}
                  aria-pressed={settings.assetType === type}
                  onClick={() => changeAssetType(type)}
                >
                  {type === 'prop' ? 'Prop' : 'Character'}
                </button>
              ))}
            </div>
          </div>

          <Category
            icon={axesIcon}
            title="Transform"
            summary={singlePart ? singlePart.name.toUpperCase() : hasSelection ? `${selectedIndices.length} SELECTED` : spec.pivot.toUpperCase()}
            open={hasSelection}
          >
            {singlePart && singleIndex !== null ? (
              <>
                <div className="segmented compact-seg">
                  {transformModes.map(([id, label]) => (
                    <button key={id} type="button" className={transformMode === id ? 'active' : ''} onClick={() => setTransformMode(id)}>{label}</button>
                  ))}
                </div>
                <Vec3Row
                  label="Position"
                  value={singlePart.position}
                  step={0.02}
                  min={-10}
                  max={10}
                  onChange={(pos) => commitSingleTransform(singleIndex, { position: pos })}
                />
                <Vec3Row
                  label="Rotation"
                  value={singlePart.rotation}
                  step={5}
                  precision={1}
                  onChange={(rot) => commitSingleTransform(singleIndex, { rotation: rot })}
                />
                <Vec3Row
                  label="Size"
                  value={singlePart.size}
                  step={0.02}
                  min={0.01}
                  max={10}
                  onChange={(size) => commitSingleTransform(singleIndex, { size })}
                />
                <div className="param">
                  <span>Quick scale</span>
                  <div className="nudge-row">
                    {[0.8, 0.9, 1.1, 1.25].map((f) => (
                      <button
                        key={f}
                        type="button"
                        className="nudge-btn mono"
                        onClick={() =>
                          commitSingleTransform(singleIndex, {
                            size: singlePart.size.map((s) => s * f) as Vec3,
                          })
                        }
                      >
                        {f}×
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : hasSelection ? (
              <>
                <div className="segmented compact-seg">
                  {transformModes.map(([id, label]) => (
                    <button key={id} type="button" className={transformMode === id ? 'active' : ''} onClick={() => setTransformMode(id)}>{label}</button>
                  ))}
                </div>
                <Vec3Row
                  label="Center"
                  value={selectionCenter}
                  step={0.02}
                  min={-10}
                  max={10}
                  onChange={(nextCenter) =>
                    commitGroupTransform(
                      [
                        nextCenter[0] - selectionCenter[0],
                        nextCenter[1] - selectionCenter[1],
                        nextCenter[2] - selectionCenter[2],
                      ],
                      [0, 0, 0],
                      [1, 1, 1],
                      selectionCenter,
                    )
                  }
                />
                <div className="param vec-row">
                  <span>Rotate Δ</span>
                  <div className="vec3">
                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                      <NumInput
                        key={axis}
                        prefix={axis}
                        ariaLabel={`Group rotate ${axis}`}
                        value={groupRotateDraft[i]}
                        step={15}
                        precision={1}
                        onCommit={(deg) => {
                          if (Math.abs(deg) > 1e-4) {
                            const delta: Vec3 = [0, 0, 0]
                            delta[i] = deg
                            commitGroupTransform([0, 0, 0], delta, [1, 1, 1], selectionCenter)
                          }
                          setGroupRotateDraft([0, 0, 0])
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="param">
                  <span>Rotate Y</span>
                  <div className="nudge-row">
                    {[-90, -15, 15, 90].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        className="nudge-btn mono"
                        onClick={() => commitGroupTransform([0, 0, 0], [0, deg, 0], [1, 1, 1], selectionCenter)}
                      >
                        {deg > 0 ? `+${deg}°` : `${deg}°`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="param vec-row">
                  <span>Scale ×</span>
                  <div className="vec3">
                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                      <NumInput
                        key={axis}
                        prefix={axis}
                        ariaLabel={`Group scale ${axis}`}
                        value={groupScaleDraft[i]}
                        step={0.1}
                        min={0.05}
                        max={10}
                        precision={2}
                        onCommit={(factor) => {
                          if (Math.abs(factor - 1) > 1e-4) {
                            const scaleVec: Vec3 = [1, 1, 1]
                            scaleVec[i] = factor
                            commitGroupTransform([0, 0, 0], [0, 0, 0], scaleVec, selectionCenter)
                          }
                          setGroupScaleDraft([1, 1, 1])
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="param">
                  <span>Scale all</span>
                  <div className="nudge-row">
                    {[0.8, 0.9, 1.1, 1.25].map((f) => (
                      <button
                        key={f}
                        type="button"
                        className="nudge-btn mono"
                        onClick={() => commitGroupTransform([0, 0, 0], [0, 0, 0], [f, f, f], selectionCenter)}
                      >
                        {f}×
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="param">
                  <span>Scale asset</span>
                  <div className="nudge-row">
                    {[0.75, 0.9, 1.1, 1.25].map((f) => (
                      <button
                        key={f}
                        type="button"
                        className="nudge-btn mono"
                        onClick={() =>
                          commitGroupTransform(
                            [0, 0, 0],
                            [0, 0, 0],
                            [f, f, f],
                            getSelectionBoundsCenter(spec, allIndices),
                            allIndices,
                          )
                        }
                      >
                        {f}×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="param">
                  <span>Rotate Y</span>
                  <div className="nudge-row">
                    {[-90, -15, 15, 90].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        className="nudge-btn mono"
                        onClick={() =>
                          commitGroupTransform(
                            [0, 0, 0],
                            [0, deg, 0],
                            [1, 1, 1],
                            getSelectionBoundsCenter(spec, allIndices),
                            allIndices,
                          )
                        }
                      >
                        {deg > 0 ? `+${deg}°` : `${deg}°`}
                      </button>
                    ))}
                  </div>
                </div>
                <Selector label="Pivot">
                  <select
                    value={spec.pivot}
                    onChange={(e) => {
                      pushHistory('pivot')
                      setSpec((curr) => ({ ...curr, pivot: e.target.value as AssetSpec['pivot'] }))
                      setSelected(null)
                    }}
                  >
                    <option value="bottom-center">Bottom-center</option>
                    <option value="center">Center</option>
                  </select>
                </Selector>
              </>
            )}
          </Category>

          <Category
            icon={paletteIcon}
            title="Palette & textures"
            summary={hasSelection ? `${selectedColors.size > 1 ? 'MIXED' : activePieceColor.toUpperCase()} · ${spec.palette.length}` : `${settings.paletteStyle.toUpperCase()} · ${calibration.tags.material.toUpperCase()}`}
            open
          >
            {hasSelection ? (
              <>
                <div className="param color-row">
                  <span>Piece color</span>
                  <label className="color-picker">
                    <input
                      type="color"
                      value={activePieceColor}
                      aria-label="Piece color picker"
                      onChange={(e) => setSelectedColor(e.target.value)}
                    />
                  </label>
                  <input
                    type="text"
                    className="hex-input mono"
                    value={hexDraft ?? activePieceColor}
                    aria-label="Piece hex color"
                    onFocus={(e) => {
                      setHexDraft(activePieceColor)
                      e.currentTarget.select()
                    }}
                    onChange={(e) => setHexDraft(e.target.value)}
                    onBlur={() => {
                      const norm = hexDraft ? normalizeHex(hexDraft) : null
                      setHexDraft(null)
                      if (norm) setSelectedColor(norm)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      else if (e.key === 'Escape') {
                        setHexDraft(null)
                        e.currentTarget.blur()
                      }
                    }}
                  />
                  {selectedColors.size > 1 && <span className="badge mono">MIXED</span>}
                </div>
                <div className="swatches">
                  {spec.palette.map((color, idx) => (
                    <button
                      key={`${color}-${idx}`}
                      type="button"
                      className={`swatch-btn${selectedPaletteSlots.has(idx) ? ' active' : ''}`}
                      style={{ background: color }}
                      title={`Assign ${color} (slot ${idx})`}
                      aria-label={`Assign palette color ${color}`}
                      onClick={() => assignSwatchToSelection(idx)}
                    />
                  ))}
                  {spec.palette.length < 16 && (
                    <label className="swatch-add" title="Add new color to palette and apply">
                      +
                      <input type="color" value={activePieceColor} aria-label="Add palette color" onChange={(e) => addAndApplySwatch(e.target.value)} />
                    </label>
                  )}
                </div>
              </>
            ) : (
              <div className="swatches">
                {spec.palette.map((color, idx) => (
                  <label key={`${idx}-${color}`} className="swatch-edit" title={`Edit palette swatch ${color}`}>
                    <i style={{ background: color }} />
                    <input
                      type="color"
                      value={color}
                      aria-label={`Edit palette swatch ${idx + 1}`}
                      onChange={(e) => editPaletteSwatch(idx, e.target.value)}
                    />
                  </label>
                ))}
                {spec.palette.length < 16 && (
                  <label className="swatch-add" title="Add new palette swatch">
                    +
                    <input type="color" value="#ffffff" aria-label="Add palette swatch" onChange={(e) => addAndApplySwatch(e.target.value)} />
                  </label>
                )}
              </div>
            )}
            <Selector label="Palette style">
              <select value={settings.paletteStyle} onChange={(e) => changePaletteStyle(e.target.value as Settings['paletteStyle'])}>
                {paletteStyles.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Selector>
            <Selector label="Material">
              <select value={settings.materialMode} onChange={(e) => update('materialMode', e.target.value as Settings['materialMode'])}>
                <option value="texture">Palette texture</option>
                <option value="vertexColor">Vertex color</option>
              </select>
            </Selector>
          </Category>

          <Category
            icon={shapesIcon}
            title="Shape & style"
            summary={hasSelection ? `${selectedIndices.length} PIECE${selectedIndices.length > 1 ? 'S' : ''}` : `${calibration.tags.roundness.toUpperCase()} · ${calibration.tags.detail.toUpperCase()}`}
            open
          >
            <Slider
              label="Detail"
              value={detailState.value}
              mixed={detailState.mixed}
              overridden={hasSelection && detailState.overridden}
              onChange={(v) => editSlider('detail', v)}
            />
            <Slider
              label="Roundness"
              value={roundnessState.value}
              mixed={roundnessState.mixed}
              overridden={hasSelection && roundnessState.overridden}
              onChange={(v) => editSlider('roundness', v)}
            />
            <Slider
              label="Surface jitter"
              value={jitterState.value}
              mixed={jitterState.mixed}
              overridden={hasSelection && jitterState.overridden}
              onChange={(v) => editSlider('jitter', v)}
            />
            {singlePart && singleIndex !== null && (
              <>
                <Selector label="Primitive">
                  <select
                    value={singlePart.primitive}
                    onChange={(e) => {
                      pushHistory('primitive')
                      setSpec((curr) => updateSinglePartShape(curr, singleIndex, { primitive: e.target.value as Part['primitive'] }))
                      setSelected(null)
                    }}
                  >
                    {primitives.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </Selector>
                {singlePart.primitive === 'cylinder' && (
                  <Slider
                    label="Taper"
                    value={singlePart.taper}
                    onChange={(v) => {
                      pushHistory(`taper:${singleIndex}`)
                      setSpec((curr) => updateSinglePartShape(curr, singleIndex, { taper: v }))
                      setSelected(null)
                    }}
                  />
                )}
                {singlePart.primitive === 'torus' && (
                  <label className="param">
                    <span>Tube</span>
                    <input
                      type="range"
                      min="0.05"
                      max="0.5"
                      step="0.01"
                      value={singlePart.tube}
                      style={{ '--v': `${((singlePart.tube - 0.05) / 0.45) * 100}%` } as CSSProperties}
                      onChange={(e) => {
                        pushHistory(`tube:${singleIndex}`)
                        setSpec((curr) => updateSinglePartShape(curr, singleIndex, { tube: e.target.valueAsNumber }))
                        setSelected(null)
                      }}
                    />
                    <output>{Math.round(singlePart.tube * 100)}</output>
                  </label>
                )}
              </>
            )}
            <Selector label="Platform">
              <select value={settings.platform} onChange={(e) => update('platform', e.target.value as Settings['platform'])}>
                {(Object.keys(platformBudgets) as Settings['platform'][]).map((p) => (
                  <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)} · {getPlatformBudget(p, settings.assetType).toLocaleString()} tris</option>
                ))}
              </select>
            </Selector>
          </Category>

          <Category
            icon={networkIcon}
            title="Geometry & appendages"
            summary={`${meshCount}M · ${triangles.toLocaleString()} / ${budget.toLocaleString()}`}
            bad={overBudget}
            open
          >
            <div className="meter"><i className={overBudget ? 'bad' : ''} style={{ width: `${Math.min(100, (triangles / budget) * 100)}%` }} /></div>

            <div className="bake-bar">
              <button
                type="button"
                className={`bake-action${allAppendagesBaked ? ' active' : ''}`}
                onClick={toggleBakeAllAppendages}
              >
                {allAppendagesBaked ? 'Unbake all' : 'Bake appendages'}
              </button>
              <button
                type="button"
                className={`bake-action${bakeWholeSingle ? ' active' : ''}`}
                onClick={toggleBakeWholeSingle}
              >
                {bakeWholeSingle ? 'Unbake 1 mesh' : 'Bake 1 mesh'}
              </button>
            </div>

            {hasSelection && (
              <div className="group-assign">
                <input
                  type="text"
                  value={effectiveGroupName}
                  placeholder="Appendage name…"
                  aria-label="Appendage group name"
                  onChange={(e) => setGroupDraft({ key: selectionKey, value: e.target.value })}
                />
                <button type="button" className="nudge-btn" onClick={() => assignGroup(false)}>Group</button>
                <button type="button" className="nudge-btn accent" onClick={() => assignGroup(true)}>Group &amp; bake</button>
              </div>
            )}

            <div className="selection-bar">
              <span className="mono">{selectedIndices.length}/{spec.parts.length} SEL</span>
              <div>
                <button type="button" className="link-btn mono" onClick={() => setSelectedIndices(allIndices)}>All</button>
                <button
                  type="button"
                  className="link-btn mono"
                  onClick={() => setSelectedIndices(allIndices.filter((i) => !selectedSet.has(i)))}
                >
                  Invert
                </button>
                <button type="button" className="link-btn mono" onClick={() => setSelectedIndices([])} disabled={!hasSelection}>None</button>
              </div>
            </div>

            <div className="appendage-list">
              {appendageGroups.map((group) => {
                const isBaked = bakeWholeSingle || bakedAppendages.includes(group.name)
                const allGroupSelected = group.partIndices.every((idx) => selectedSet.has(idx))
                const someGroupSelected = !allGroupSelected && group.partIndices.some((idx) => selectedSet.has(idx))
                return (
                  <div key={group.name} className="appendage-group">
                    <div className="appendage-head">
                      <button
                        type="button"
                        className={`appendage-select${allGroupSelected ? ' active' : someGroupSelected ? ' partial' : ''}`}
                        onClick={(e) => handleAppendageClick(group.partIndices, e)}
                      >
                        <b>{group.name}</b>
                        <small className="mono">{group.partIndices.length}p</small>
                      </button>
                      <button
                        type="button"
                        className={`bake-pill mono${isBaked ? ' active' : ''}`}
                        disabled={bakeWholeSingle}
                        onClick={() => toggleBakeAppendage(group.name)}
                        title={bakeWholeSingle ? 'Whole asset baked into 1 mesh' : isBaked ? 'Unbake appendage' : 'Bake appendage into 1 mesh'}
                      >
                        {bakeWholeSingle ? '1-Mesh' : isBaked ? 'Baked' : 'Bake'}
                      </button>
                    </div>
                    <div className="parts">
                      {group.partIndices.map((i) => {
                        const part = spec.parts[i]
                        const overridden = hasPartOverrides(part)
                        return (
                          <button
                            key={`${part.name}-${i}`}
                            type="button"
                            className={selectedSet.has(i) ? 'active' : ''}
                            onClick={(e) => handlePartRowClick(i, e)}
                          >
                            <i style={{ background: spec.palette[part.paletteIndex] }} />
                            <span>{part.name}</span>
                            {overridden && <em className="override-dot" title="Custom piece settings" />}
                            <small className="mono">{part.primitive}</small>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Category>

          <Category icon={slidersIcon} title="Generation" summary={`SEED ${Math.round(seedState.value)}${seedState.mixed ? '~' : ''}`}>
            <div className="param">
              <span>
                Seed
                {hasSelection && seedState.overridden && <em className="override-dot" title="Custom piece seed" />}
              </span>
              <label className="numeric">
                <small>SEED</small>
                <input
                  type="number"
                  min="0"
                  max={maxSeed}
                  value={Math.round(seedState.value)}
                  onChange={(e) => editSeed(e.target.valueAsNumber)}
                />
              </label>
              <button className="icon-button" onClick={() => editSeed(Math.floor(Math.random() * maxSeed))} aria-label="Randomize seed">
                <Icon src={shuffleIcon} size={13} />
              </button>
            </div>
          </Category>
        </div>

        <div className="export">
          <div className="export-heading"><b>Export asset</b><span className="mono">SCALE 1.0 · METERS · Y-UP</span></div>
          <div className="segmented">{(Object.keys(formats) as Format[]).map((key) => <button key={key} className={format === key ? 'active' : ''} onClick={() => setFormat(key)}>{formats[key]}</button>)}</div>
          <div className="export-meta mono">
            <span>Est. GLB {formatBytes(bytes)} · {meshCount} {meshCount === 1 ? 'mesh' : 'meshes'}</span>
            <span>{format === 'obj' ? 'ZIP · OBJ + MTL + PNG' : format === 'json' ? 'ASSET SPEC' : 'UNITY RECOMMENDED'}</span>
          </div>
          <button className="secondary" onClick={exportAsset}><Icon src={downloadIcon} size={16} />Export {spec.name}</button>
        </div>
      </aside>

      <footer className="statusbar mono">
        <span className="engine"><i className={busy ? 'busy' : ''} />{busy ? 'GENERATING' : 'ENGINE ONLINE'}<b>Gemini</b></span>
        <span role="status">{notice || 'Inspector edits selected piece(s) or whole asset · Bake appendages when ready'}</span>
        <span className="help"><Icon src={keyboardIcon} size={12} />⌘Z Undo · ⌘A Select all · R Reset view</span>
      </footer>
    </main>
  )
}
