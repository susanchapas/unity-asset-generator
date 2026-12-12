import { Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3, type DataTexture } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { BuiltAsset, Settings } from '../spec/contracts'
import { cellUv, createPaletteTexture, linearColor } from './palette'

export type PaintOptions = {
  bake?: 'none' | 'appendages' | 'single' | Iterable<string>
}

export function uvAttribute(count: number, paletteIndex: number): Float32BufferAttribute {
  const [u, v] = cellUv(paletteIndex)
  const uv = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) uv.set([u, v], i * 2)
  return new Float32BufferAttribute(uv, 2)
}

function colorAttribute(count: number, hex: string): Float32BufferAttribute {
  const { r, g, b } = linearColor(hex)
  const color = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) color.set([r, g, b], i * 3)
  return new Float32BufferAttribute(color, 3)
}

/** Group named after the asset with one Mesh per part or baked appendage. Geometry is cloned, the input stays untouched. */
export function paintAsset(
  asset: BuiltAsset,
  palette: string[],
  mode: Settings['materialMode'],
  options?: PaintOptions,
): Group {
  let paletteTexture: DataTexture | null = null
  const materials = new Map<boolean, MeshStandardMaterial>()
  const getMaterial = (smooth: boolean) => {
    const existing = materials.get(smooth)
    if (existing) return existing
    const material = new MeshStandardMaterial({
      flatShading: !smooth,
      roughness: smooth ? 0.58 : 1,
      metalness: 0,
      name: 'palette',
    })
    if (mode === 'texture') {
      paletteTexture ??= createPaletteTexture(palette)
      material.map = paletteTexture
    } else {
      material.vertexColors = true
    }
    materials.set(smooth, material)
    return material
  }

  const paintPartGeometry = (partIndex: number) => {
    const part = asset.parts[partIndex]
    const geometry = part.geometry.clone()
    const count = geometry.getAttribute('position').count
    if (mode === 'texture') geometry.setAttribute('uv', uvAttribute(count, part.paletteIndex))
    else geometry.setAttribute('color', colorAttribute(count, palette[part.paletteIndex] ?? '#ffffff'))
    return geometry
  }

  const createPartMesh = (partIndex: number) => {
    const part = asset.parts[partIndex]
    const geometry = paintPartGeometry(partIndex)
    const smooth = part.smooth ?? Boolean(asset.smooth)
    const mesh = new Mesh(geometry, getMaterial(smooth))
    mesh.name = part.name
    mesh.userData.paletteIndex = part.paletteIndex
    mesh.userData.partIndices = [partIndex]
    mesh.userData.appendage = part.appendage ?? part.name
    mesh.userData.baked = false
    return mesh
  }

  const createBakedMesh = (meshName: string, partIndices: number[], appendageName: string, centerPivot: boolean) => {
    const geometries = partIndices.map((idx) => paintPartGeometry(idx))
    const merged = mergeGeometries(geometries, false)
    for (const g of geometries) g.dispose()
    if (!merged) throw new Error('Parts have incompatible geometry attributes')

    const center = new Vector3()
    if (centerPivot) {
      merged.computeBoundingBox()
      merged.boundingBox!.getCenter(center)
      merged.translate(-center.x, -center.y, -center.z)
    }

    const anySmooth = partIndices.some((i) => asset.parts[i].smooth ?? Boolean(asset.smooth))
    const mesh = new Mesh(merged, getMaterial(anySmooth))
    if (centerPivot) mesh.position.copy(center)
    mesh.name = meshName
    mesh.userData.paletteIndex = asset.parts[partIndices[0]].paletteIndex
    mesh.userData.partIndices = [...partIndices]
    mesh.userData.appendage = appendageName
    mesh.userData.baked = true

    if (mode !== 'texture') {
      const totalVertices = merged.getAttribute('position').count
      const combinedUv = new Float32Array(totalVertices * 2)
      let offset = 0
      for (const idx of partIndices) {
        const part = asset.parts[idx]
        const count = part.geometry.getAttribute('position').count
        const partUv = uvAttribute(count, part.paletteIndex).array as Float32Array
        combinedUv.set(partUv, offset)
        offset += partUv.length
      }
      mesh.userData.paletteUv = new Float32BufferAttribute(combinedUv, 2)
    }

    return mesh
  }

  const group = new Group()
  group.name = asset.name

  const bake = options?.bake ?? 'none'
  if (bake === 'single') {
    if (asset.parts.length > 0) {
      const allIndices = asset.parts.map((_, i) => i)
      group.add(createBakedMesh(asset.name, allIndices, asset.name, false))
    }
    return group
  }

  if (bake === 'none') {
    for (let i = 0; i < asset.parts.length; i++) group.add(createPartMesh(i))
    return group
  }

  const byAppendage = new Map<string, number[]>()
  asset.parts.forEach((part, index) => {
    const key = part.appendage ?? part.name
    const list = byAppendage.get(key)
    if (list) list.push(index)
    else byAppendage.set(key, [index])
  })

  if (bake === 'appendages') {
    for (const [appendageName, indices] of byAppendage.entries()) {
      group.add(createBakedMesh(appendageName, indices, appendageName, true))
    }
    return group
  }

  const bakedSet = new Set(bake)
  const emittedAppendages = new Set<string>()
  asset.parts.forEach((part, index) => {
    const appendageName = part.appendage ?? part.name
    if (bakedSet.has(appendageName)) {
      if (emittedAppendages.has(appendageName)) return
      emittedAppendages.add(appendageName)
      const indices = byAppendage.get(appendageName)!
      group.add(createBakedMesh(appendageName, indices, appendageName, true))
    } else {
      group.add(createPartMesh(index))
    }
  })

  return group
}
