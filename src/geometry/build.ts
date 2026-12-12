import { Box3, BufferGeometry, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { inferAppendage } from '../editor/appendages'
import { getPlatformBudget, type BuiltAsset, type BuiltPart, type Settings } from '../spec/contracts'
import type { AssetSpec, Part } from '../spec/schema'
import { buildPrimitive } from './primitives'
import { mulberry32 } from './prng'

const MIN_SEGMENTS = 3
const MAX_SEGMENTS = 64

const scaledSegments = (part: Part, detail: number) =>
  'segments' in part
    ? Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.round(part.segments * 2 ** (detail * 2 - 1))))
    : MIN_SEGMENTS

const triangleCount = (geometry: BufferGeometry) => geometry.getAttribute('position').count / 3

/** Scales and centers the geometry so its bounding box is exactly `size`. */
function fitToSize(geometry: BufferGeometry, size: Part['size']) {
  geometry.computeBoundingBox()
  const box = geometry.boundingBox!
  const extent = box.getSize(new Vector3())
  const center = box.getCenter(new Vector3())
  geometry.translate(-center.x, -center.y, -center.z)
  geometry.scale(size[0] / extent.x, size[1] / extent.y, size[2] / extent.z)
}

/** Vertices sharing a position get the same offset, so no cracks open. */
function jitterVertices(geometry: BufferGeometry, amplitude: number, seed: number) {
  if (amplitude <= 0) return
  const random = mulberry32(seed)
  const offsets = new Map<string, number[]>()
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
    const key = [x, y, z].map((v) => Math.round(v * 1e4)).join()
    let offset = offsets.get(key)
    if (!offset) {
      offset = [0, 0, 0].map(() => (random() * 2 - 1) * amplitude)
      offsets.set(key, offset)
    }
    position.setXYZ(i, x + offset[0], y + offset[1], z + offset[2])
  }
}

function buildPart(part: Part, index: number, segments: number, settings: Settings) {
  const roundness = part.roundness ?? settings.roundness
  const jitter = part.jitter ?? settings.jitter
  const seed = part.seed ?? settings.seed
  const raw = buildPrimitive(part, segments, roundness)
  const geometry = raw.index ? raw.toNonIndexed() : raw
  for (const name of Object.keys(geometry.attributes)) if (name !== 'position') geometry.deleteAttribute(name)
  fitToSize(geometry, part.size)
  jitterVertices(geometry, jitter * 0.05 * Math.min(...part.size), seed + index * 7919)
  const [rx, ry, rz] = part.rotation.map(MathUtils.degToRad)
  const rotation = new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ'))
  geometry.applyMatrix4(new Matrix4().compose(new Vector3(...part.position), rotation, new Vector3(1, 1, 1)))
  return geometry
}

/**
 * Averages face normals at shared vertex positions within `creaseAngleDeg`.
 * Keeps the geometry non-indexed so triangle counts and mergeParts remain unchanged.
 */
function computeSmoothNormals(geometry: BufferGeometry, creaseAngleDeg: number) {
  geometry.computeVertexNormals()
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const buckets = new Map<string, number[]>()

  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => Math.round(v * 1e4)).join()
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = []
      buckets.set(key, bucket)
    }
    bucket.push(i)
  }

  const faceNormals = new Float32Array(normal.array)
  const cosLimit = creaseAngleDeg >= 180 ? -1 : Math.cos(MathUtils.degToRad(creaseAngleDeg))

  for (const indices of buckets.values()) {
    if (creaseAngleDeg >= 180) {
      let nx = 0
      let ny = 0
      let nz = 0
      for (const i of indices) {
        nx += faceNormals[i * 3]
        ny += faceNormals[i * 3 + 1]
        nz += faceNormals[i * 3 + 2]
      }
      const len = Math.hypot(nx, ny, nz) || 1
      for (const i of indices) normal.setXYZ(i, nx / len, ny / len, nz / len)
      continue
    }

    for (const i of indices) {
      const fx = faceNormals[i * 3]
      const fy = faceNormals[i * 3 + 1]
      const fz = faceNormals[i * 3 + 2]
      let nx = 0
      let ny = 0
      let nz = 0
      for (const j of indices) {
        const jx = faceNormals[j * 3]
        const jy = faceNormals[j * 3 + 1]
        const jz = faceNormals[j * 3 + 2]
        if (fx * jx + fy * jy + fz * jz >= cosLimit) {
          nx += jx
          ny += jy
          nz += jz
        }
      }
      const len = Math.hypot(nx, ny, nz) || 1
      normal.setXYZ(i, nx / len, ny / len, nz / len)
    }
  }
  normal.needsUpdate = true
}

function applyPivot(geometries: BufferGeometry[], parts: Part[], pivot: AssetSpec['pivot'], settings: Settings) {
  const bounds = new Box3()
  for (const geometry of geometries) {
    geometry.computeBoundingBox()
    bounds.union(geometry.boundingBox!)
  }
  const center = bounds.getCenter(new Vector3())
  const offset = new Vector3(-center.x, pivot === 'center' ? -center.y : -bounds.min.y, -center.z)
  geometries.forEach((geometry, i) => {
    geometry.translate(offset.x, offset.y, offset.z)
    const primitive = parts[i].primitive
    const partSmooth = (parts[i].roundness ?? settings.roundness) >= 0.5
    if (!partSmooth || primitive === 'box') geometry.computeVertexNormals()
    else if (primitive === 'cylinder') computeSmoothNormals(geometry, 60)
    else computeSmoothNormals(geometry, 180)
  })
  return offset.toArray()
}

/** Builds every part, then lowers segment counts of the highest triangle-density parts until the platform budget is met. */
export function buildAsset(spec: AssetSpec, settings: Settings): BuiltAsset {
  const budget = getPlatformBudget(settings.platform, spec.assetType)
  const segments = spec.parts.map((part) => scaledSegments(part, part.detail ?? settings.detail))
  const geometries = spec.parts.map((part, i) => buildPart(part, i, segments[i], settings))
  const triangles = geometries.map(triangleCount)
  const partScale = spec.parts.map((part) => {
    const [sx, sy, sz] = part.size
    return Math.sqrt(sx * sy + sy * sz + sz * sx)
  })

  const total = () => triangles.reduce((sum, n) => sum + n, 0)
  while (total() > budget) {
    let target = -1
    let maxDensity = -1
    spec.parts.forEach((part, i) => {
      const reducible = part.primitive !== 'box' && segments[i] > MIN_SEGMENTS
      if (!reducible) return
      const density = triangles[i] / partScale[i]
      if (density > maxDensity) {
        maxDensity = density
        target = i
      }
    })
    if (target < 0) break
    segments[target]--
    geometries[target] = buildPart(spec.parts[target], target, segments[target], settings)
    triangles[target] = triangleCount(geometries[target])
  }

  const smooth = settings.roundness >= 0.5
  const pivotOffset = applyPivot(geometries, spec.parts, spec.pivot, settings)
  const parts = spec.parts.map((part, i) => ({
    name: part.name,
    paletteIndex: part.paletteIndex,
    geometry: geometries[i],
    smooth: (part.roundness ?? settings.roundness) >= 0.5,
    appendage: inferAppendage(part, spec),
  }))
  return { name: spec.name, parts, triangles: total(), budget, pivotOffset, smooth }
}

export function mergeParts(parts: BuiltPart[]): BufferGeometry {
  const merged = mergeGeometries(parts.map((part) => part.geometry))
  if (!merged) throw new Error('Parts have incompatible geometry attributes')
  return merged
}
