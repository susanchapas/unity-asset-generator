import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { Settings } from '../spec/contracts'
import type { AssetSpec, Part } from '../spec/schema'

export type Vec3 = [number, number, number]
export type PartTransformEdit = Partial<Pick<Part, 'position' | 'rotation' | 'size'>>
export type PartOverrideKey = 'detail' | 'roundness' | 'jitter' | 'seed'
export type PartOverridePatch = Partial<Pick<Part, PartOverrideKey>>

export const round3 = (v: number): number => Math.round(v * 1000) / 1000
const clampPos = (v: number): number => round3(MathUtils.clamp(v, -10, 10))
const clampSize = (v: number): number => round3(MathUtils.clamp(v, 0.01, 10))
const clampVec = (vec: Vec3, fn: (v: number) => number): Vec3 => [fn(vec[0]), fn(vec[1]), fn(vec[2])]

/** Validates #rgb or #rrggbb and returns lowercase #rrggbb, or null if invalid. */
export function normalizeHex(value: string): string | null {
  const trimmed = value.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(trimmed)) return `#${[...trimmed].map((c) => c + c).join('')}`
  if (/^[0-9a-f]{6}$/.test(trimmed)) return `#${trimmed}`
  return null
}

function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [(h / 6) * 360, s, l]
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = (((h % 360) + 360) % 360) / 360
  const sat = MathUtils.clamp(s, 0, 1)
  const light = MathUtils.clamp(l, 0, 1)
  if (sat === 0) {
    const ch = Math.round(light * 255).toString(16).padStart(2, '0')
    return `#${ch}${ch}${ch}`
  }
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat
  const p = 2 * light - q
  const hueToRgb = (t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  const toHex = (c: number) => Math.round(MathUtils.clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')
  return `#${toHex(hueToRgb(hue + 1 / 3))}${toHex(hueToRgb(hue))}${toHex(hueToRgb(hue - 1 / 3))}`
}

function lerpHue(h: number, target: number, alpha: number): number {
  const delta = ((((target - h) % 360) + 540) % 360) - 180
  return h + delta * alpha
}

/** Applies an inspector palette style preset to a single hex color. */
export function applyPaletteStyleToHex(hex: string, style: Settings['paletteStyle']): string {
  const normalized = normalizeHex(hex) ?? '#ffffff'
  if (style === 'auto') return normalized
  const [h, s, l] = hexToHsl(normalized)
  switch (style) {
    case 'warm': {
      const nextH = s < 0.08 ? h : lerpHue(h, 28, 0.35)
      const nextS = s < 0.08 ? s : Math.min(0.92, s + 0.08)
      return hslToHex(nextH, nextS, l)
    }
    case 'cool': {
      const nextH = s < 0.08 ? h : lerpHue(h, 210, 0.35)
      const nextS = s < 0.08 ? s : Math.min(0.92, s + 0.05)
      return hslToHex(nextH, nextS, l)
    }
    case 'pastel': {
      const nextS = s < 0.08 ? s : Math.min(0.58, Math.max(s * 0.85, 0.3))
      const nextL = l < 0.2 ? l * 0.7 + 0.08 : 0.78 + (l - 0.78) * 0.35
      return hslToHex(h, nextS, nextL)
    }
    case 'muted': {
      const nextS = s * 0.52
      const nextL = 0.5 + (l - 0.5) * 0.85
      return hslToHex(h, nextS, nextL)
    }
  }
}

export function normalizeSelection(indices: Iterable<number>, partCount: number): number[] {
  const set = new Set<number>()
  for (const index of indices) {
    if (Number.isInteger(index) && index >= 0 && index < partCount) set.add(index)
  }
  return [...set].sort((a, b) => a - b)
}

export function toggleIndices(current: number[], target: number[]): number[] {
  if (target.length === 0) return current
  const currentSet = new Set(current)
  const allSelected = target.every((index) => currentSet.has(index))
  if (allSelected) {
    const remove = new Set(target)
    return current.filter((index) => !remove.has(index))
  }
  for (const index of target) currentSet.add(index)
  return [...currentSet].sort((a, b) => a - b)
}

export function rangeSelectIndices(orderedIndices: number[], anchor: number | null, target: number): number[] {
  if (anchor === null) return [target]
  const start = orderedIndices.indexOf(anchor)
  const end = orderedIndices.indexOf(target)
  if (start < 0 || end < 0) return [target]
  const lo = Math.min(start, end)
  const hi = Math.max(start, end)
  return orderedIndices.slice(lo, hi + 1).sort((a, b) => a - b)
}

/** Sets the color of the specified parts, reusing or updating slots and respecting the 16-color palette cap. */
export function setPartsColor(spec: AssetSpec, indices: number[], hex: string): { spec: AssetSpec; warning?: string } {
  const normalized = normalizeHex(hex)
  const selected = normalizeSelection(indices, spec.parts.length)
  if (!normalized || selected.length === 0) return { spec }

  const existingIndex = spec.palette.indexOf(normalized)
  if (existingIndex >= 0) {
    return { spec: assignPartsPaletteIndex(spec, selected, existingIndex) }
  }

  const selectedSet = new Set(selected)
  const usedByUnselected = new Set<number>()
  spec.parts.forEach((part, i) => {
    if (!selectedSet.has(i)) usedByUnselected.add(part.paletteIndex)
  })

  const selectedSlots = new Set(selected.map((i) => spec.parts[i].paletteIndex))
  if (selectedSlots.size === 1) {
    const [sharedSlot] = [...selectedSlots]
    if (!usedByUnselected.has(sharedSlot)) {
      const palette = spec.palette.map((c, idx) => (idx === sharedSlot ? normalized : c))
      return { spec: { ...spec, palette } }
    }
  }

  if (spec.palette.length < 16) {
    const nextIndex = spec.palette.length
    const palette = [...spec.palette, normalized]
    const parts = spec.parts.map((part, i) => (selectedSet.has(i) ? { ...part, paletteIndex: nextIndex } : part))
    return { spec: { ...spec, palette, parts } }
  }

  for (let slot = 0; slot < spec.palette.length; slot++) {
    if (!usedByUnselected.has(slot)) {
      const palette = spec.palette.map((c, idx) => (idx === slot ? normalized : c))
      const parts = spec.parts.map((part, i) => (selectedSet.has(i) ? { ...part, paletteIndex: slot } : part))
      return { spec: { ...spec, palette, parts } }
    }
  }

  return { spec, warning: 'Palette is full (16 colors max). Edit an existing swatch or reuse one.' }
}

export function assignPartsPaletteIndex(spec: AssetSpec, indices: number[], paletteIndex: number): AssetSpec {
  if (paletteIndex < 0 || paletteIndex >= spec.palette.length) return spec
  const selected = new Set(normalizeSelection(indices, spec.parts.length))
  if (selected.size === 0) return spec
  return {
    ...spec,
    parts: spec.parts.map((part, i) => (selected.has(i) ? { ...part, paletteIndex } : part)),
  }
}

export function updatePaletteSwatch(spec: AssetSpec, paletteIndex: number, hex: string): AssetSpec {
  const normalized = normalizeHex(hex)
  if (!normalized || paletteIndex < 0 || paletteIndex >= spec.palette.length) return spec
  return {
    ...spec,
    palette: spec.palette.map((c, idx) => (idx === paletteIndex ? normalized : c)),
  }
}

export function addPaletteSwatch(spec: AssetSpec, hex: string): { spec: AssetSpec; index: number; warning?: string } {
  const normalized = normalizeHex(hex)
  if (!normalized) return { spec, index: 0 }
  const existing = spec.palette.indexOf(normalized)
  if (existing >= 0) return { spec, index: existing }
  if (spec.palette.length >= 16) {
    return { spec, index: spec.palette.length - 1, warning: 'Palette is full (16 colors max).' }
  }
  return {
    spec: { ...spec, palette: [...spec.palette, normalized] },
    index: spec.palette.length,
  }
}

/** Applies a palette style either to the whole asset or only to the selected parts. */
export function applyPaletteStyleToSpec(
  spec: AssetSpec,
  basePartColors: string[],
  style: Settings['paletteStyle'],
  indices: number[] | null,
): { spec: AssetSpec; warning?: string } {
  if (indices === null) {
    const palette: string[] = []
    const indexByHex = new Map<string, number>()
    const parts = spec.parts.map((part, i) => {
      const baseHex = basePartColors[i] ?? spec.palette[part.paletteIndex] ?? '#ffffff'
      const styled = applyPaletteStyleToHex(baseHex, style)
      let paletteIndex = indexByHex.get(styled)
      if (paletteIndex === undefined) {
        if (palette.length < 16) {
          paletteIndex = palette.length
          palette.push(styled)
          indexByHex.set(styled, paletteIndex)
        } else {
          paletteIndex = palette.length - 1
        }
      }
      return { ...part, paletteIndex }
    })
    return { spec: { ...spec, palette: palette.length > 0 ? palette : spec.palette, parts } }
  }

  const selected = normalizeSelection(indices, spec.parts.length)
  if (selected.length === 0) return { spec }

  const byHex = new Map<string, number[]>()
  for (const i of selected) {
    const baseHex = basePartColors[i] ?? spec.palette[spec.parts[i].paletteIndex] ?? '#ffffff'
    const styled = applyPaletteStyleToHex(baseHex, style)
    const group = byHex.get(styled)
    if (group) group.push(i)
    else byHex.set(styled, [i])
  }

  let current = spec
  let warning: string | undefined
  for (const [hex, groupIndices] of byHex.entries()) {
    const result = setPartsColor(current, groupIndices, hex)
    current = result.spec
    if (result.warning) warning = result.warning
  }
  return { spec: current, warning }
}

export function updatePartsOverrides(spec: AssetSpec, indices: number[] | null, patch: PartOverridePatch): AssetSpec {
  const keys = Object.keys(patch) as PartOverrideKey[]
  if (keys.length === 0) return spec

  if (indices !== null && indices.length > 0) {
    const selected = new Set(normalizeSelection(indices, spec.parts.length))
    return {
      ...spec,
      parts: spec.parts.map((part, i) => {
        if (!selected.has(i)) return part
        const next = { ...part }
        for (const key of keys) {
          const val = patch[key]
          if (val === undefined) delete next[key]
          else next[key] = val as never
        }
        return next
      }),
    }
  }

  return {
    ...spec,
    parts: spec.parts.map((part) => {
      const next = { ...part }
      for (const key of keys) delete next[key]
      return next
    }),
  }
}

export function clearPartOverrides(spec: AssetSpec, indices: number[] | null): AssetSpec {
  const selected = indices === null ? null : new Set(normalizeSelection(indices, spec.parts.length))
  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (selected && !selected.has(i)) return part
      const { detail: _d, roundness: _r, jitter: _j, seed: _s, ...rest } = part
      return rest as Part
    }),
  }
}

export function hasPartOverrides(part: Part): boolean {
  return part.detail !== undefined || part.roundness !== undefined || part.jitter !== undefined || part.seed !== undefined
}

export function assignPartsAppendage(spec: AssetSpec, indices: number[], appendageName: string): AssetSpec {
  const selected = new Set(normalizeSelection(indices, spec.parts.length))
  if (selected.size === 0) return spec
  const trimmed = appendageName.trim().slice(0, 40)
  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (!selected.has(i)) return part
      if (!trimmed) {
        const { appendage: _a, ...rest } = part
        return rest as Part
      }
      return { ...part, appendage: trimmed }
    }),
  }
}

export function getSelectionBoundsCenter(spec: AssetSpec, indices: number[]): Vec3 {
  const selected = normalizeSelection(indices, spec.parts.length)
  if (selected.length === 0) return [0, 0, 0]
  if (selected.length === 1) return [...spec.parts[selected[0]].position] as Vec3

  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity

  for (const i of selected) {
    const part = spec.parts[i]
    const [px, py, pz] = part.position
    const [sx, sy, sz] = part.size
    minX = Math.min(minX, px - sx / 2)
    minY = Math.min(minY, py - sy / 2)
    minZ = Math.min(minZ, pz - sz / 2)
    maxX = Math.max(maxX, px + sx / 2)
    maxY = Math.max(maxY, py + sy / 2)
    maxZ = Math.max(maxZ, pz + sz / 2)
  }

  return [round3((minX + maxX) / 2), round3((minY + maxY) / 2), round3((minZ + maxZ) / 2)]
}

export function updateSinglePartTransform(spec: AssetSpec, index: number, edit: PartTransformEdit): AssetSpec {
  if (index < 0 || index >= spec.parts.length) return spec
  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (i !== index) return part
      return {
        ...part,
        ...(edit.position ? { position: clampVec(edit.position, clampPos) } : {}),
        ...(edit.rotation ? { rotation: clampVec(edit.rotation, round3) } : {}),
        ...(edit.size ? { size: clampVec(edit.size, clampSize) } : {}),
      }
    }),
  }
}

export function updateSinglePartShape(
  spec: AssetSpec,
  index: number,
  patch: { primitive?: Part['primitive']; taper?: number; tube?: number; segments?: number },
): AssetSpec {
  if (index < 0 || index >= spec.parts.length) return spec
  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (i !== index) return part
      const targetPrimitive = patch.primitive ?? part.primitive
      const baseSegments = MathUtils.clamp(Math.round(patch.segments ?? ('segments' in part ? part.segments : 12)), 3, 64)
      const { segments: _seg, taper: _tap, tube: _tub, ...common } = part as Part & {
        segments?: number
        taper?: number
        tube?: number
      }

      switch (targetPrimitive) {
        case 'box':
          return { ...common, primitive: 'box' }
        case 'cylinder':
          return {
            ...common,
            primitive: 'cylinder',
            segments: baseSegments,
            taper: MathUtils.clamp(patch.taper ?? (part.primitive === 'cylinder' ? part.taper : 1), 0, 1),
          }
        case 'capsule':
          return { ...common, primitive: 'capsule', segments: baseSegments }
        case 'sphere':
          return { ...common, primitive: 'sphere', segments: baseSegments }
        case 'torus':
          return {
            ...common,
            primitive: 'torus',
            segments: baseSegments,
            tube: MathUtils.clamp(patch.tube ?? (part.primitive === 'torus' ? part.tube : 0.25), 0.05, 0.5),
          }
      }
    }),
  }
}

export function translateParts(spec: AssetSpec, indices: number[], delta: Vec3): AssetSpec {
  const selected = new Set(normalizeSelection(indices, spec.parts.length))
  if (selected.size === 0) return spec
  const [dx, dy, dz] = delta
  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (!selected.has(i)) return part
      return {
        ...part,
        position: [
          clampPos(part.position[0] + dx),
          clampPos(part.position[1] + dy),
          clampPos(part.position[2] + dz),
        ],
      }
    }),
  }
}

export function rotatePartsAroundPivot(spec: AssetSpec, indices: number[], eulerDeg: Vec3, pivot: Vec3): AssetSpec {
  const selected = new Set(normalizeSelection(indices, spec.parts.length))
  if (selected.size === 0) return spec
  const deltaQuat = new Quaternion().setFromEuler(
    new Euler(MathUtils.degToRad(eulerDeg[0]), MathUtils.degToRad(eulerDeg[1]), MathUtils.degToRad(eulerDeg[2]), 'XYZ'),
  )
  const pivotVec = new Vector3(...pivot)

  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (!selected.has(i)) return part
      const pos = new Vector3(...part.position).sub(pivotVec).applyQuaternion(deltaQuat).add(pivotVec)
      const partQuat = new Quaternion().setFromEuler(
        new Euler(
          MathUtils.degToRad(part.rotation[0]),
          MathUtils.degToRad(part.rotation[1]),
          MathUtils.degToRad(part.rotation[2]),
          'XYZ',
        ),
      )
      const nextEuler = new Euler().setFromQuaternion(deltaQuat.clone().multiply(partQuat), 'XYZ')
      return {
        ...part,
        position: [clampPos(pos.x), clampPos(pos.y), clampPos(pos.z)],
        rotation: [
          round3(MathUtils.radToDeg(nextEuler.x)),
          round3(MathUtils.radToDeg(nextEuler.y)),
          round3(MathUtils.radToDeg(nextEuler.z)),
        ],
      }
    }),
  }
}

export function scalePartsAroundPivot(spec: AssetSpec, indices: number[], scale: Vec3, pivot: Vec3): AssetSpec {
  const selected = new Set(normalizeSelection(indices, spec.parts.length))
  if (selected.size === 0) return spec
  const [sx, sy, sz] = scale.map((v) => Math.abs(v)) as Vec3
  const pivotVec = new Vector3(...pivot)

  return {
    ...spec,
    parts: spec.parts.map((part, i) => {
      if (!selected.has(i)) return part
      const rel = new Vector3(...part.position).sub(pivotVec)
      const nextPos: Vec3 = [
        clampPos(pivotVec.x + rel.x * sx),
        clampPos(pivotVec.y + rel.y * sy),
        clampPos(pivotVec.z + rel.z * sz),
      ]
      const rotMat = new Matrix4().makeRotationFromEuler(
        new Euler(
          MathUtils.degToRad(part.rotation[0]),
          MathUtils.degToRad(part.rotation[1]),
          MathUtils.degToRad(part.rotation[2]),
          'XYZ',
        ),
      )
      const bx = new Vector3()
      const by = new Vector3()
      const bz = new Vector3()
      rotMat.extractBasis(bx, by, bz)
      const scaleFactor = (basis: Vector3) =>
        Math.hypot(basis.x * sx, basis.y * sy, basis.z * sz)

      return {
        ...part,
        position: nextPos,
        size: [
          clampSize(part.size[0] * scaleFactor(bx)),
          clampSize(part.size[1] * scaleFactor(by)),
          clampSize(part.size[2] * scaleFactor(bz)),
        ],
      }
    }),
  }
}
