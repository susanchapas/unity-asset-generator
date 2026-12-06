import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { ContactShadows, Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Box3, EdgesGeometry, MathUtils, Matrix4, Mesh, Sphere, Vector3, type Group, type LineSegments, type MeshStandardMaterial, type Object3D, type PerspectiveCamera } from 'three'
import type { AssetSpec, Part } from '../spec/schema'
import { icons } from './icons'

type Vec3 = [number, number, number]
type Controls = ComponentRef<typeof OrbitControls>
type TransformMode = 'translate' | 'rotate' | 'scale'
export type PartEdit = Pick<Part, 'position' | 'rotation' | 'size'>

const homeView: Vec3 = [4.3, 3.3, 5.2]
const transformModes: [TransformMode, string][] = [['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']]
const modeKeys: Record<string, TransformMode> = { w: 'translate', e: 'rotate', r: 'scale' }
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)

function Fit({ object }: { object: Object3D }) {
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
    camera.position.copy(sphere.center).addScaledVector(new Vector3(...homeView).normalize(), distance)
    camera.near = distance / 100
    camera.far = distance * 100
    camera.updateProjectionMatrix()
    controls.target.copy(sphere.center)
    controls.update()
  }, [ready, get, object])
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
    for (const o of [mesh, line.current]) {
      o.matrixAutoUpdate = false
      o.matrix.copy(matrix)
      o.matrixWorldNeedsUpdate = true
    }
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
  return (
    <>
      <group ref={proxy} />
      <lineSegments ref={line} geometry={edges} matrixAutoUpdate={false} renderOrder={1}>
        <lineBasicMaterial color="#c3f76b" depthTest={false} transparent />
      </lineSegments>
      <TransformControls
        object={proxy}
        mode={mode}
        space={mode === 'translate' ? 'world' : 'local'}
        size={1.1}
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
  busy: boolean
  partIndex: number | null
  onSelectPart(index: number | null): void
  onEditPart(index: number, edit: PartEdit): void
  onCancel(): void
}

export function Stage({
  object,
  spec,
  assetId,
  offset,
  triangles,
  budget,
  busy,
  partIndex,
  onSelectPart,
  onEditPart,
  onCancel,
}: StageProps) {
  const controls = useRef<Controls>(null)
  const down = useRef({ x: 0, y: 0 })
  const [grid, setGrid] = useState(true)
  const [wireframe, setWireframe] = useState(false)
  const [spin, setSpin] = useState(false)
  const [mode, setMode] = useState<TransformMode>('translate')
  const [fitCount, setFitCount] = useState(0)
  const [fittedId, setFittedId] = useState(assetId)
  const resetView = () => setFitCount((n) => n + 1)
  if (fittedId !== assetId) {
    setFittedId(assetId)
    resetView()
  }
  const part = partIndex === null ? null : spec.parts[partIndex]
  const mesh = partIndex === null ? undefined : object.children[partIndex]
  const editing = part !== null

  const pick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 3) return
    e.stopPropagation()
    onSelectPart(object.children.indexOf(e.object))
  }
  const miss = (e: MouseEvent) => {
    if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 4) onSelectPart(null)
  }

  useEffect(() => {
    object.traverse((o) => {
      if (o instanceof Mesh) [o.material].flat().forEach((m: MeshStandardMaterial) => { m.wireframe = wireframe })
    })
  }, [object, wireframe])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (editing && key in modeKeys) setMode(modeKeys[key])
      else if (key === 'r') resetView()
      else if (key === 'escape') onSelectPart(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, onSelectPart])

  return (
    <div className="stage" onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY } }}>
      <Canvas camera={{ position: homeView, fov: 35 }} dpr={[1, 2]} onPointerMissed={miss}>
        <hemisphereLight args={['#fff6e5', '#7f9888', 1.15]} />
        <directionalLight position={[4, 7, 5]} intensity={2.0} color="#fff7eb" />
        <directionalLight position={[-4, 3, -3]} intensity={0.85} color="#ffd9b8" />
        <primitive object={object} onClick={pick} />
        {part && mesh instanceof Mesh && (
          <PartEditor key={partIndex} mesh={mesh} part={part} offset={offset} mode={mode} onEdit={(edit) => onEditPart(partIndex!, edit)} />
        )}
        <ContactShadows position={[0, -0.01, 0]} opacity={0.38} scale={8} blur={2.6} far={3.5} color="#26211e" />
        {grid && <Grid infiniteGrid cellSize={0.5} sectionSize={2.5} cellColor="#2f3537" sectionColor="#3f4648" fadeDistance={22} />}
        <OrbitControls ref={controls} makeDefault enablePan autoRotate={spin} />
        <Fit key={fitCount} object={object} />
      </Canvas>

      <div className="stage-bar floating">
        <b className="stage-name">{spec.name}</b>
        <span className={triangles > budget ? 'stage-tris bad mono' : 'stage-tris mono'}>
          {triangles.toLocaleString()} tris
        </span>
        <i className="divider" />
        <button
          type="button"
          className={`stage-btn${wireframe ? ' on' : ''}`}
          aria-pressed={wireframe}
          title="Toggle wireframe"
          onClick={() => setWireframe((w) => !w)}
        >
          Wireframe
        </button>
        <button
          type="button"
          className={`stage-btn${grid ? ' on' : ''}`}
          aria-pressed={grid}
          title="Toggle floor grid"
          onClick={() => setGrid((g) => !g)}
        >
          Grid
        </button>
        <button
          type="button"
          className={`stage-btn${spin ? ' on' : ''}`}
          aria-pressed={spin}
          title="Toggle turntable spin"
          onClick={() => setSpin((s) => !s)}
        >
          Spin
        </button>
        <button
          type="button"
          className="stage-btn"
          title="Reset camera (R)"
          onClick={resetView}
        >
          Reset
        </button>
      </div>

      <div className="overlay-bottom">
        {busy && (
          <div className="progress floating">
            <img className="spin" src={icons.loader} width={14} height={14} alt="" />
            <span>Generating…</span>
            <button type="button" className="mini-btn" onClick={onCancel}>Cancel</button>
          </div>
        )}
        {part && (
          <div className="edit-bar floating">
            <b>{part.name}</b>
            <div className="segmented">
              {transformModes.map(([id, label]) => (
                <button key={id} type="button" className={mode === id ? 'active' : ''} onClick={() => setMode(id)}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="done" onClick={() => onSelectPart(null)}>Done</button>
          </div>
        )}
      </div>
    </div>
  )
}
