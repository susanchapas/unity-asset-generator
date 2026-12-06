import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import type { Part } from '../spec/schema'

/** Box with edges and corners chamfered by `chamfer` meters. */
function chamferedBox([x, y, z]: Part['size'], chamfer: number) {
  if (chamfer <= 0) return new BoxGeometry(x, y, z)
  const [hx, hy, hz] = [x / 2, y / 2, z / 2]
  const points: Vector3[] = []
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1])
        points.push(
          new Vector3(sx * (hx - chamfer), sy * hy, sz * hz),
          new Vector3(sx * hx, sy * (hy - chamfer), sz * hz),
          new Vector3(sx * hx, sy * hy, sz * (hz - chamfer)),
        )
  return new ConvexGeometry(points)
}

function buildLathe(profile: [number, number][], segments: number): BufferGeometry {
  const allZero = profile.every(([r]) => r <= 0)
  const points = profile.map(([r, y], i) => new Vector2(allZero && i === 0 ? 0.001 : r, y))
  if (points[0].x > 0) points.unshift(new Vector2(0, points[0].y))
  if (points[points.length - 1].x > 0) points.push(new Vector2(0, points[points.length - 1].y))
  return new LatheGeometry(points, segments)
}

function buildTube(path: [number, number, number][], radius: number, taper: number, segments: number): BufferGeometry {
  const rawPoints = path.map(([x, y, z]) => new Vector3(x, y, z))
  const first = rawPoints[0]
  const degenerate = rawPoints.every((p) => p.distanceToSquared(first) < 1e-12)
  const curvePoints = degenerate ? [first.clone(), first.clone().add(new Vector3(0, 0.001, 0))] : rawPoints
  const curve = new CatmullRomCurve3(curvePoints)
  const tubular = Math.max(4, segments)
  const radial = Math.max(4, Math.round(segments * 0.6))
  const { normals, binormals } = curve.computeFrenetFrames(tubular, false)
  const endRadius = Math.max(0.002, radius * taper)
  const positions: number[] = []
  const indices: number[] = []
  const point = new Vector3()

  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular
    curve.getPointAt(t, point)
    const r = radius + (endRadius - radius) * t
    const normal = normals[i]
    const binormal = binormals[i]
    for (let j = 0; j < radial; j++) {
      const angle = (j / radial) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      positions.push(
        point.x + r * (cos * normal.x + sin * binormal.x),
        point.y + r * (cos * normal.y + sin * binormal.y),
        point.z + r * (cos * normal.z + sin * binormal.z),
      )
    }
  }

  const startCenterIndex = (tubular + 1) * radial
  curve.getPointAt(0, point)
  positions.push(point.x, point.y, point.z)
  const endCenterIndex = startCenterIndex + 1
  curve.getPointAt(1, point)
  positions.push(point.x, point.y, point.z)

  for (let i = 0; i < tubular; i++) {
    for (let j = 0; j < radial; j++) {
      const jNext = (j + 1) % radial
      const a = i * radial + j
      const b = (i + 1) * radial + j
      const c = (i + 1) * radial + jNext
      const d = i * radial + jNext
      indices.push(a, d, b, d, c, b)
    }
  }

  const lastRingOffset = tubular * radial
  for (let j = 0; j < radial; j++) {
    const jNext = (j + 1) % radial
    indices.push(startCenterIndex, jNext, j)
    indices.push(endCenterIndex, lastRingOffset + j, lastRingOffset + jNext)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  return geometry
}

/**
 * Builds a primitive of roughly unit size (the box is built at full size). The caller fits it to the part size.
 * `segments` is ignored for boxes.
 */
export function buildPrimitive(part: Part, segments: number, roundness: number): BufferGeometry {
  switch (part.primitive) {
    case 'box':
      return chamferedBox(part.size, roundness * 0.25 * Math.min(...part.size))
    case 'cylinder':
      return new CylinderGeometry(0.5 * part.taper, 0.5, 1, segments, 1)
    case 'capsule': {
      const [sx, sy, sz] = part.size
      const radius = Math.min(sx, sz) / 2
      const length = Math.max(0, sy - 2 * radius)
      return new CapsuleGeometry(radius, length, Math.max(2, Math.round(segments / 3)), segments)
    }
    case 'sphere':
      return new SphereGeometry(0.5, segments, Math.max(2, Math.round(segments / 2)))
    case 'torus': {
      const tube = 0.5 * part.tube
      const torus = new TorusGeometry(0.5 - tube, tube, Math.max(3, Math.ceil(segments / 2)), segments)
      torus.rotateX(Math.PI / 2)
      return torus
    }
    case 'lathe':
      return buildLathe(part.profile, segments)
    case 'tube':
      return buildTube(part.path, part.radius, part.taper, segments)
  }
}
