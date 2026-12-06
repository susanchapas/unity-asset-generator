import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import type { AssemblyPart, AssemblySpec, AttachSpec, Axis, Side } from '../spec/assembly.ts'
import { maxPartsByAssetType, type AssetSpec, type Part } from '../spec/schema.ts'

type Vec3 = [number, number, number]

interface ExpandedPart {
  part: AssemblyPart
  name: string
  isRight: boolean
  tilt: Vec3
  attach?: AttachSpec
}

interface SolvedEntry {
  position: Vector3
  semanticQuat: Quaternion
  baseQuat: Quaternion
  worldQuat: Quaternion
  semanticSize: Vec3
  localSize: Vec3
  part: AssemblyPart
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const round4 = (n: number) => {
  const rounded = Math.round(n * 1e4) / 1e4
  return Object.is(rounded, -0) ? 0 : rounded
}

function flipSide(side: Side): Side {
  if (side === 'left') return 'right'
  if (side === 'right') return 'left'
  return side
}

function expandParts(assembly: AssemblySpec): ExpandedPart[] {
  const rawMap = new Map<string, AssemblyPart>()
  for (const part of assembly.parts) {
    if (rawMap.has(part.name)) throw new Error(`Duplicate part name: ${part.name}`)
    rawMap.set(part.name, part)
  }

  for (const part of assembly.parts) {
    if (!part.attach) continue
    const parent = rawMap.get(part.attach.parent)
    if (!parent) throw new Error(`Part "${part.name}" references unknown parent "${part.attach.parent}"`)
    if (!part.mirror && parent.mirror) {
      throw new Error(`Part "${part.name}" cannot attach to mirrored parent "${parent.name}" without mirror: true`)
    }
  }

  const roots = assembly.parts.filter((part) => !part.attach)
  if (roots.length > 1) {
    throw new Error(
      `Only one root part may omit attach; add attach to: ${roots.slice(1).map((p) => p.name).join(', ')}`,
    )
  }

  const expanded: ExpandedPart[] = []
  for (const part of assembly.parts) {
    const baseTilt: Vec3 = part.tilt ? [...part.tilt] : [0, 0, 0]
    if (!part.mirror) {
      expanded.push({ part, name: part.name, isRight: false, tilt: baseTilt, attach: part.attach })
      continue
    }

    const parentIsMirrored = Boolean(part.attach && rawMap.get(part.attach.parent)?.mirror)
    const leftName = `Left${part.name}`.slice(0, 40)
    const rightName = `Right${part.name}`.slice(0, 40)

    expanded.push({
      part,
      name: leftName,
      isRight: false,
      tilt: baseTilt,
      attach: part.attach
        ? {
            ...part.attach,
            parent: parentIsMirrored ? `Left${part.attach.parent}`.slice(0, 40) : part.attach.parent,
          }
        : undefined,
    })

    const rightPart: AssemblyPart =
      part.primitive === 'tube'
        ? { ...part, path: part.path.map(([x, y, z]) => [-x, y, z]) }
        : part

    expanded.push({
      part: rightPart,
      name: rightName,
      isRight: true,
      tilt: [baseTilt[0], -baseTilt[1], -baseTilt[2]],
      attach: part.attach
        ? {
            ...part.attach,
            parent: parentIsMirrored ? `Right${part.attach.parent}`.slice(0, 40) : part.attach.parent,
            side: flipSide(part.attach.side),
            ...(part.attach.at ? { at: [-part.attach.at[0], part.attach.at[1]] as [number, number] } : {}),
          }
        : undefined,
    })
  }

  const seen = new Set<string>()
  for (const entry of expanded) {
    if (seen.has(entry.name)) throw new Error(`Duplicate expanded part name: ${entry.name}`)
    seen.add(entry.name)
  }

  const maxParts = maxPartsByAssetType[assembly.assetType]
  if (expanded.length > maxParts) {
    throw new Error(`Expanded part count (${expanded.length}) exceeds limit (${maxParts}) for ${assembly.assetType}`)
  }

  return expanded
}

function topologicalOrder(expanded: ExpandedPart[]): number[] {
  const indexByName = new Map<string, number>()
  expanded.forEach((entry, i) => indexByName.set(entry.name, i))

  const inDegree = new Array<number>(expanded.length).fill(0)
  const children: number[][] = expanded.map(() => [])

  expanded.forEach((entry, i) => {
    if (!entry.attach) return
    const parentIndex = indexByName.get(entry.attach.parent)
    if (parentIndex === undefined) {
      throw new Error(`Part "${entry.name}" references unknown parent "${entry.attach.parent}"`)
    }
    inDegree[i] = 1
    children[parentIndex].push(i)
  })

  const queue: number[] = []
  inDegree.forEach((deg, i) => {
    if (deg === 0) queue.push(i)
  })

  const order: number[] = []
  while (queue.length > 0) {
    const idx = queue.shift()!
    order.push(idx)
    for (const childIdx of children[idx]) {
      inDegree[childIdx]--
      if (inDegree[childIdx] === 0) queue.push(childIdx)
    }
  }

  if (order.length < expanded.length) {
    const stuck = expanded.filter((_, i) => inDegree[i] > 0).map((e) => e.name)
    throw new Error(`Circular attachment dependency involving: ${stuck.join(', ')}`)
  }

  return order
}

function mapAxis(
  primitive: AssemblyPart['primitive'],
  axis: Axis = 'y',
  [sx, sy, sz]: Vec3,
  isRight: boolean,
): { baseEuler: Vec3; localSize: Vec3 } {
  if (primitive === 'capsule' || primitive === 'cylinder' || primitive === 'lathe') {
    if (axis === 'z') return { baseEuler: [90, 0, 0], localSize: [sx, sz, sy] }
    if (axis === 'x') return { baseEuler: [0, 0, isRight ? 90 : -90], localSize: [sy, sx, sz] }
    return { baseEuler: [0, 0, 0], localSize: [sx, sy, sz] }
  }
  if (primitive === 'torus') {
    if (axis === 'z') return { baseEuler: [90, 0, 0], localSize: [sx, sz, sy] }
    if (axis === 'x') return { baseEuler: [0, 0, isRight ? -90 : 90], localSize: [sy, sx, sz] }
    return { baseEuler: [0, 0, 0], localSize: [sx, sy, sz] }
  }
  return { baseEuler: [0, 0, 0], localSize: [sx, sy, sz] }
}

function faceBasis(side: Exclude<Side, 'center'>): { N: Vector3; U: Vector3; V: Vector3 } {
  switch (side) {
    case 'front':
      return { N: new Vector3(0, 0, 1), U: new Vector3(1, 0, 0), V: new Vector3(0, 1, 0) }
    case 'back':
      return { N: new Vector3(0, 0, -1), U: new Vector3(1, 0, 0), V: new Vector3(0, 1, 0) }
    case 'top':
      return { N: new Vector3(0, 1, 0), U: new Vector3(1, 0, 0), V: new Vector3(0, 0, 1) }
    case 'bottom':
      return { N: new Vector3(0, -1, 0), U: new Vector3(1, 0, 0), V: new Vector3(0, 0, 1) }
    case 'left':
      return { N: new Vector3(1, 0, 0), U: new Vector3(0, 0, 1), V: new Vector3(0, 1, 0) }
    case 'right':
      return { N: new Vector3(-1, 0, 0), U: new Vector3(0, 0, -1), V: new Vector3(0, 1, 0) }
  }
}

function sampleLatheRadius(profile: [number, number][], t: number): number {
  const sorted = [...profile].sort((a, b) => a[1] - b[1])
  const minY = sorted[0][1]
  const maxY = sorted[sorted.length - 1][1]
  const maxR = Math.max(...sorted.map(([r]) => r)) || 1
  const targetY = minY + t * (maxY - minY)
  for (let i = 0; i < sorted.length - 1; i++) {
    const [r0, y0] = sorted[i]
    const [r1, y1] = sorted[i + 1]
    if (targetY <= y1 || i === sorted.length - 2) {
      const span = y1 - y0
      const alpha = span > 1e-6 ? clamp((targetY - y0) / span, 0, 1) : 0
      return clamp((r0 + (r1 - r0) * alpha) / maxR, 0.05, 1)
    }
  }
  return clamp(sorted[sorted.length - 1][0] / maxR, 0.05, 1)
}

function radialFactor(part: AssemblyPart, yNorm: number): number {
  const t = (yNorm + 1) / 2
  if (part.primitive === 'cylinder') {
    const taper = part.taper ?? 1
    return Math.max(0.05, 1 + (taper - 1) * t)
  }
  if (part.primitive === 'lathe') {
    return sampleLatheRadius(part.profile, t)
  }
  return 1
}

function evaluateSurface(
  parent: SolvedEntry,
  side: Side,
  at: [number, number] = [0, 0],
): { surfacePoint: Vector3; outwardNormal: Vector3 } {
  if (side === 'center') {
    return { surfacePoint: parent.position.clone(), outwardNormal: new Vector3(0, 0, 0) }
  }

  const u = clamp(at[0], -1, 1)
  const v = clamp(at[1], -1, 1)
  const { N, U, V } = faceBasis(side)
  const [sx, sy, sz] = parent.semanticSize
  const [hX, hY, hZ] = [sx / 2, sy / 2, sz / 2]
  const hN = Math.abs(N.x) * hX + Math.abs(N.y) * hY + Math.abs(N.z) * hZ
  const hU = Math.abs(U.x) * hX + Math.abs(U.y) * hY + Math.abs(U.z) * hZ
  const hV = Math.abs(V.x) * hX + Math.abs(V.y) * hY + Math.abs(V.z) * hZ

  let pointSem: Vector3
  let normalSem: Vector3
  const primitive = parent.part.primitive

  if (primitive === 'box' || primitive === 'tube') {
    pointSem = N.clone().multiplyScalar(hN).addScaledVector(U, u * hU).addScaledVector(V, v * hV)
    normalSem = N.clone()
  } else if (primitive === 'sphere' || primitive === 'capsule') {
    const r = Math.hypot(u, v)
    const scale = r > 0.98 ? 0.98 / r : 1
    const uEff = u * scale
    const vEff = v * scale
    const w = Math.sqrt(Math.max(0, 1 - uEff * uEff - vEff * vEff))
    pointSem = U.clone().multiplyScalar(uEff * hU).addScaledVector(V, vEff * hV).addScaledVector(N, w * hN)
    normalSem = new Vector3(pointSem.x / (hX * hX), pointSem.y / (hY * hY), pointSem.z / (hZ * hZ)).normalize()
  } else {
    const invBaseQuat = parent.baseQuat.clone().invert()
    const nC = N.clone().applyQuaternion(invBaseQuat)
    const uC = U.clone().applyQuaternion(invBaseQuat)
    const vC = V.clone().applyQuaternion(invBaseQuat)
    const [rx, hy, rz] = [parent.localSize[0] / 2, parent.localSize[1] / 2, parent.localSize[2] / 2]

    let pointC: Vector3
    let normalC: Vector3

    if (primitive === 'torus') {
      const tube = parent.part.tube ?? 0.25
      if (Math.abs(nC.y) > 0.5) {
        const ySign = Math.sign(nC.y)
        normalC = new Vector3(0, ySign, 0)
        if (Math.hypot(u, v) < 1e-4) {
          pointC = new Vector3(0, ySign * hy, 0)
        } else {
          const dir = uC.clone().multiplyScalar(u).addScaledVector(vC, v)
          dir.y = 0
          if (dir.lengthSq() > 0) dir.normalize()
          pointC = new Vector3(dir.x * (1 - tube) * rx, ySign * hy, dir.z * (1 - tube) * rz)
        }
      } else {
        const isUHeight = Math.abs(uC.y) > 0.5
        const yAxis = isUHeight ? uC : vC
        const tHoriz = isUHeight ? vC : uC
        const yRaw = isUHeight ? u : v
        const hRaw = isUHeight ? v : u
        const yNorm = clamp(yRaw * Math.sign(yAxis.y), -0.98, 0.98)
        const hCoord = clamp(hRaw, -0.98, 0.98)
        const theta = Math.asin(hCoord)
        const phi = Math.asin(yNorm)
        const dirXZ = nC.clone().multiplyScalar(Math.cos(theta)).addScaledVector(tHoriz, Math.sin(theta))
        dirXZ.y = 0
        const radFrac = 1 - tube + tube * Math.cos(phi)
        pointC = new Vector3(dirXZ.x * rx * radFrac, hy * Math.sin(phi), dirXZ.z * rz * radFrac)
        normalC = new Vector3(
          (dirXZ.x * Math.cos(phi)) / (tube * rx),
          Math.sin(phi) / hy,
          (dirXZ.z * Math.cos(phi)) / (tube * rz),
        ).normalize()
      }
    } else {
      if (Math.abs(nC.y) > 0.5) {
        const ySign = Math.sign(nC.y)
        const rCap = radialFactor(parent.part, ySign)
        const r = Math.hypot(u, v)
        const scale = r > 1 ? 1 / r : 1
        const offset = uC.clone().multiplyScalar(u * scale).addScaledVector(vC, v * scale)
        pointC = new Vector3(offset.x * rx * rCap, ySign * hy, offset.z * rz * rCap)
        normalC = new Vector3(0, ySign, 0)
      } else {
        const isUHeight = Math.abs(uC.y) > 0.5
        const yAxis = isUHeight ? uC : vC
        const tHoriz = isUHeight ? vC : uC
        const yRaw = isUHeight ? u : v
        const hRaw = isUHeight ? v : u
        const yNorm = clamp(yRaw * Math.sign(yAxis.y), -1, 1)
        const hCoord = clamp(hRaw, -0.98, 0.98)
        const theta = Math.asin(hCoord)
        const dirXZ = nC.clone().multiplyScalar(Math.cos(theta)).addScaledVector(tHoriz, Math.sin(theta))
        dirXZ.y = 0
        const rF = radialFactor(parent.part, yNorm)
        pointC = new Vector3(dirXZ.x * rx * rF, yNorm * hy, dirXZ.z * rz * rF)
        const yPlus = Math.min(1, yNorm + 0.02)
        const yMinus = Math.max(-1, yNorm - 0.02)
        const span = yPlus - yMinus
        const drDy = span > 0 ? (radialFactor(parent.part, yPlus) - radialFactor(parent.part, yMinus)) / span : 0
        normalC = new Vector3(dirXZ.x / rx, -drDy / hy, dirXZ.z / rz).normalize()
      }
    }

    pointSem = pointC.applyQuaternion(parent.baseQuat)
    normalSem = normalC.applyQuaternion(parent.baseQuat).normalize()
  }

  const surfacePoint = pointSem.applyQuaternion(parent.semanticQuat).add(parent.position)
  const outwardNormal = normalSem.applyQuaternion(parent.semanticQuat).normalize()
  return { surfacePoint, outwardNormal }
}

function alignToSurface(side: Exclude<Side, 'center'>, outwardNormal: Vector3): Quaternion {
  const sideDir = faceBasis(side).N
  const dot = sideDir.dot(outwardNormal)
  if (dot < -0.9999) {
    const ortho = Math.abs(sideDir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
    const axis = sideDir.clone().cross(ortho).normalize()
    return new Quaternion().setFromAxisAngle(axis, Math.PI)
  }
  return new Quaternion().setFromUnitVectors(sideDir, outwardNormal)
}

function childHalfThickness(
  primitive: AssemblyPart['primitive'],
  localSize: Vec3,
  worldQuat: Quaternion,
  normal: Vector3,
): number {
  const ax = new Vector3(localSize[0] / 2, 0, 0).applyQuaternion(worldQuat)
  const ay = new Vector3(0, localSize[1] / 2, 0).applyQuaternion(worldQuat)
  const az = new Vector3(0, 0, localSize[2] / 2).applyQuaternion(worldQuat)
  if (primitive === 'box' || primitive === 'tube') {
    return Math.abs(normal.dot(ax)) + Math.abs(normal.dot(ay)) + Math.abs(normal.dot(az))
  }
  return Math.hypot(normal.dot(ax), normal.dot(ay), normal.dot(az))
}

function toAssetPart(entry: ExpandedPart, solved: SolvedEntry): Part {
  const euler = new Euler().setFromQuaternion(solved.worldQuat, 'XYZ')
  const base = {
    name: entry.name,
    size: solved.localSize.map(round4) as Vec3,
    position: solved.position.toArray().map(round4) as Vec3,
    rotation: [euler.x, euler.y, euler.z].map((r) => round4(MathUtils.radToDeg(r))) as Vec3,
    paletteIndex: entry.part.paletteIndex,
  }

  switch (entry.part.primitive) {
    case 'box':
      return { ...base, primitive: 'box' }
    case 'cylinder':
      return {
        ...base,
        primitive: 'cylinder',
        segments: entry.part.segments ?? 12,
        taper: entry.part.taper ?? 1,
      }
    case 'capsule':
      return {
        ...base,
        primitive: 'capsule',
        segments: entry.part.segments ?? 12,
      }
    case 'sphere':
      return {
        ...base,
        primitive: 'sphere',
        segments: entry.part.segments ?? 12,
      }
    case 'torus':
      return {
        ...base,
        primitive: 'torus',
        segments: entry.part.segments ?? 12,
        tube: entry.part.tube ?? 0.25,
      }
    case 'lathe':
      return {
        ...base,
        primitive: 'lathe',
        segments: entry.part.segments ?? 12,
        profile: entry.part.profile,
      }
    case 'tube':
      return {
        ...base,
        primitive: 'tube',
        segments: entry.part.segments ?? 12,
        path: entry.part.path,
        radius: entry.part.radius ?? 0.1,
        taper: entry.part.taper ?? 1,
      }
  }
}

export function solveAssembly(assembly: AssemblySpec): AssetSpec {
  const expanded = expandParts(assembly)
  const order = topologicalOrder(expanded)
  const solvedByName = new Map<string, SolvedEntry>()

  for (const idx of order) {
    const entry = expanded[idx]
    const { baseEuler, localSize } = mapAxis(entry.part.primitive, entry.part.axis, entry.part.size, entry.isRight)
    const baseQuat = new Quaternion().setFromEuler(
      new Euler(
        MathUtils.degToRad(baseEuler[0]),
        MathUtils.degToRad(baseEuler[1]),
        MathUtils.degToRad(baseEuler[2]),
        'XYZ',
      ),
    )

    let position = new Vector3(0, 0, 0)
    let alignQuat = new Quaternion()

    if (entry.attach) {
      const parent = solvedByName.get(entry.attach.parent)
      if (!parent) throw new Error(`Part "${entry.name}" references unknown parent "${entry.attach.parent}"`)
      if (entry.attach.side === 'center') {
        position = parent.position.clone()
      } else {
        const { surfacePoint, outwardNormal } = evaluateSurface(parent, entry.attach.side, entry.attach.at)
        if (entry.attach.align === 'surface') {
          alignQuat = alignToSurface(entry.attach.side, outwardNormal)
        }
        const tiltQuatTmp = new Quaternion().setFromEuler(
          new Euler(
            MathUtils.degToRad(entry.tilt[0]),
            MathUtils.degToRad(entry.tilt[1]),
            MathUtils.degToRad(entry.tilt[2]),
            'XYZ',
          ),
        )
        const worldQuatTmp = tiltQuatTmp.clone().multiply(alignQuat).multiply(baseQuat)
        const halfThick = childHalfThickness(entry.part.primitive, localSize, worldQuatTmp, outwardNormal)
        const embed = clamp(entry.attach.embed ?? 0.2, 0, 1)
        position = surfacePoint.clone().addScaledVector(outwardNormal, halfThick * (1 - 2 * embed))
      }
    }

    const tiltQuat = new Quaternion().setFromEuler(
      new Euler(
        MathUtils.degToRad(entry.tilt[0]),
        MathUtils.degToRad(entry.tilt[1]),
        MathUtils.degToRad(entry.tilt[2]),
        'XYZ',
      ),
    )
    const semanticQuat = tiltQuat.clone().multiply(alignQuat)
    const worldQuat = semanticQuat.clone().multiply(baseQuat)

    solvedByName.set(entry.name, {
      position,
      semanticQuat,
      baseQuat,
      worldQuat,
      semanticSize: entry.part.size,
      localSize,
      part: entry.part,
    })
  }

  return {
    name: assembly.name,
    assetType: assembly.assetType,
    palette: assembly.palette,
    pivot: assembly.pivot,
    parts: expanded.map((entry) => toAssetPart(entry, solvedByName.get(entry.name)!)),
  }
}
