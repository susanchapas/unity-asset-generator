import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { ContactShadows, Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Box3, EdgesGeometry, MathUtils, Matrix4, Mesh, Sphere, Vector3, type Group, type LineSegments, type MeshStandardMaterial, type Object3D, type PerspectiveCamera } from 'three'
import type { AssetSpec, Part } from '../spec/schema'
import { Icon } from './Icon'
import { icons } from './icons'

type Vec3 = [number, number, number]
type Controls = ComponentRef<typeof OrbitControls>
type TransformMode = 'translate' | 'rotate' | 'scale'
export type PartEdit = Pick<Part, 'position' | 'rotation' | 'size'>

const views: Record<'home' | 'front' | 'side' | 'top', Vec3> = {
  home: [4.3, 3.3, 5.2],
  front: [0, 0, 1],
  side: [1, 0, 0],
  top: [0, 1, 0.001],
}
const transformModes: [TransformMode, string][] = [['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']]
const modeKeys: Record<string, TransformMode> = { w: 'translate', e: 'rotate', r: 'scale' }
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)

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
    camera.near = distance / 100; camera.far = distance * 100; camera.updateProjectionMatrix()
    controls.target.copy(sphere.center); controls.update()
  }, [ready, get, object, dir])
  return null
}

function PartEditor({ mesh, part, offset, mode, onEdit }: { mesh: Mesh; part: Part; offset: Vec3; mode: TransformMode; onEdit(edit: PartEdit): void }) {
  const proxy = useRef<Group>(null!)
  const line = useRef<LineSegments>(null!)
  const start = useRef(new Matrix4())
  const edges = useMemo(() => new EdgesGeometry(mesh.geometry, 1), [mesh])
  useEffect(() => () => edges.dispose(), [edges])
  useLayoutEffect(() => {
    const p = proxy.current
    p.position.set(...part.position).add(new Vector3(...offset))
    p.rotation.set(...(part.rotation.map(MathUtils.degToRad) as Vec3))
    p.scale.set(1, 1, 1)
    p.updateMatrix()
    start.current.copy(p.matrix).invert()
    line.current.matrix.identity()
    line.current.matrixWorldNeedsUpdate = true
  }, [part, offset])
  const follow = () => {
    const p = proxy.current
    p.updateMatrix()
    const matrix = new Matrix4().multiplyMatrices(p.matrix, start.current)
    for (const o of [mesh, line.current]) { o.matrixAutoUpdate = false; o.matrix.copy(matrix); o.matrixWorldNeedsUpdate = true }
  }
  const commit = () => {
    const p = proxy.current
    const round = (v: number) => Math.round(v * 1000) / 1000
    onEdit({
      position: p.position.toArray().map((v, i) => round(MathUtils.clamp(v - offset[i], -10, 10))) as Vec3,
      rotation: [p.rotation.x, p.rotation.y, p.rotation.z].map((r) => round(MathUtils.radToDeg(r))) as Vec3,
      size: part.size.map((s, i) => round(MathUtils.clamp(s * Math.abs(p.scale.getComponent(i)), 0.01, 10))) as Vec3,
    })
  }
  return <>
    <group ref={proxy} />
    <lineSegments ref={line} geometry={edges} matrixAutoUpdate={false} renderOrder={1}><lineBasicMaterial color="#c3f76b" depthTest={false} transparent /></lineSegments>
    <TransformControls object={proxy} mode={mode} space={mode === 'translate' ? 'world' : 'local'} size={1.1} onObjectChange={follow} onMouseUp={commit} />
  </>
}

type StageProps = {
  object: Object3D; spec: AssetSpec; assetId: number; offset: Vec3; triangles: number; budget: number; materialLabel: string; busy: boolean
  partIndex: number | null; onSelectPart(index: number | null): void; onEditPart(index: number, edit: PartEdit): void
}

export function Stage({ object, spec, assetId, offset, triangles, budget, materialLabel, busy, partIndex, onSelectPart, onEditPart }: StageProps) {
  const controls = useRef<Controls>(null)
  const down = useRef({ x: 0, y: 0 })
  const [pan, setPan] = useState(false)
  const [grid, setGrid] = useState(true)
  const [wireframe, setWireframe] = useState(false)
  const [spin, setSpin] = useState(false)
  const [mode, setMode] = useState<TransformMode>('translate')
  const [view, setViewState] = useState({ dir: views.home, n: 0 })
  const [fittedId, setFittedId] = useState(assetId)
  const setView = (dir: Vec3) => setViewState((current) => ({ dir, n: current.n + 1 }))
  if (fittedId !== assetId) { setFittedId(assetId); setView(views.home) }
  const part = partIndex === null ? null : spec.parts[partIndex]
  const mesh = partIndex === null ? undefined : object.children[partIndex]
  const editing = part !== null
  const pick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 3) return
    e.stopPropagation()
    onSelectPart(object.children.indexOf(e.object))
  }
  const miss = (e: MouseEvent) => { if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 4) onSelectPart(null) }
  const zoom = (factor: number) => {
    const c = controls.current
    if (!c) return
    c.object.position.sub(c.target).multiplyScalar(factor).add(c.target); c.update()
  }
  useEffect(() => {
    object.traverse((o) => { if (o instanceof Mesh) [o.material].flat().forEach((m: MeshStandardMaterial) => { m.wireframe = wireframe }) })
  }, [object, wireframe])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (editing && key in modeKeys) setMode(modeKeys[key])
      else if (key === 'r') setView(views.home)
      else if (key === 'escape') onSelectPart(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, onSelectPart])
  return <div className="stage" onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY } }}>
    <Canvas camera={{ position: views.home, fov: 35 }} dpr={[1, 2]} onPointerMissed={miss}>
      <hemisphereLight args={['#fff6e5', '#7f9888', 1.15]} /><directionalLight position={[4, 7, 5]} intensity={2.0} color="#fff7eb" /><directionalLight position={[-4, 3, -3]} intensity={0.85} color="#ffd9b8" />
      <primitive object={object} onClick={pick} />
      {part && mesh instanceof Mesh && <PartEditor key={partIndex} mesh={mesh} part={part} offset={offset} mode={mode} onEdit={(edit) => onEditPart(partIndex!, edit)} />}
      <ContactShadows position={[0, -0.01, 0]} opacity={0.38} scale={8} blur={2.6} far={3.5} color="#26211e" />
      {grid && <Grid infiniteGrid cellSize={0.5} sectionSize={2.5} cellColor="#2f3537" sectionColor="#3f4648" fadeDistance={22} />}
      <OrbitControls ref={controls} makeDefault enablePan={pan} autoRotate={spin} />
      <Fit key={view.n} object={object} dir={view.dir} />
    </Canvas>
    <div className="shading floating">
      <span className="shading-mode"><Icon src={icons.circle} size={12} />{materialLabel}</span><i className="divider" />
      <button className={`tool sm${grid ? ' on' : ''}`} onClick={() => setGrid(!grid)} aria-label="Toggle grid" aria-pressed={grid}><Icon src={icons.grid} size={16} /></button>
      <button className={`tool sm${wireframe ? ' on' : ''}`} onClick={() => setWireframe(!wireframe)} aria-label="Toggle wireframe" aria-pressed={wireframe}><Icon src={icons.boxTool} size={16} /></button>
      <span className="muted">Wireframe</span>
    </div>
    <div className="tools floating">
      <button className={`tool${pan ? '' : ' on'}`} onClick={() => setPan(false)} aria-label="Orbit" aria-pressed={!pan}><Icon src={icons.orbit} size={16} /></button>
      <button className={`tool${pan ? ' on' : ''}`} onClick={() => setPan(true)} aria-label="Pan" aria-pressed={pan}><Icon src={icons.hand} size={16} /></button>
      <button className="tool" onClick={() => zoom(0.8)} aria-label="Zoom in"><Icon src={icons.zoomIn} size={16} /></button>
      <button className="tool" onClick={() => zoom(1.25)} aria-label="Zoom out"><Icon src={icons.zoomOut} size={16} /></button>
      <i className="tool-divider" />
      <button className="tool" onClick={() => setView(views.home)} aria-label="Reset view"><Icon src={icons.scan} size={16} /></button>
      <button className={`tool${spin ? ' on' : ''}`} onClick={() => setSpin(!spin)} aria-label="Turntable" aria-pressed={spin}><Icon src={icons.rotate} size={16} /></button>
    </div>
    <div className="orientation">
      <Icon src={icons.cube} size={46} />
      <div>{(['front', 'side', 'top'] as const).map((side) => <button key={side} onClick={() => setView(views[side])}>{side}</button>)}</div>
    </div>
    <div className="mesh-stats"><b className={triangles > budget ? 'bad' : ''}>{triangles.toLocaleString()} tris</b><span>{spec.parts.length} parts · {spec.palette.length} colors</span></div>
    <div className="overlay-bottom">
      {busy && <div className="progress floating">
        <div className="progress-summary"><img className="spin" src={icons.loader} width={14} height={14} alt="" /><b>Generating asset</b><span>Gemini</span></div>
        <div className="progress-track"><i /></div>
        <small>Keep exploring the current asset while the next one generates.</small>
      </div>}
      {part && <div className="edit-bar floating">
        <b>{part.name}</b><small className="mono">{part.primitive}</small>
        <div className="segmented">{transformModes.map(([id, label]) => <button key={id} className={mode === id ? 'active' : ''} onClick={() => setMode(id)}>{label}</button>)}</div>
        <button className="done" onClick={() => onSelectPart(null)}>Done</button>
      </div>}
    </div>
    <div className="nav-hints">{(editing ? ['W  Move', 'E  Rotate', 'R  Scale', 'ESC  Deselect'] : ['CLICK  Select part', 'DRAG  Orbit', 'SCROLL  Zoom', 'R  Reset view']).map((hint) => <span key={hint}>{hint}</span>)}</div>
    <div className="axis"><img src={icons.axes} width={34} height={30} alt="" /><span>Y</span></div>
  </div>
}
