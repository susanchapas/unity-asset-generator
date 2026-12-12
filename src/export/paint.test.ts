import { Box3, Color, Mesh, MeshStandardMaterial, NearestFilter, SRGBColorSpace } from 'three'
import { describe, expect, it } from 'vitest'
import { createPaletteTexture, paintAsset } from '.'
import { getAppendageGroups } from '../editor/appendages'
import { buildAsset } from '../geometry'
import { defaultSettings } from '../spec/contracts'
import knightRaw from '../spec/samples/knight.json'
import { assetSpecSchema } from '../spec/schema'
import { buildTestAsset, samples } from './testSupport'

const palette = ['#ff0000', '#00ff00', '#0000ff', '#123456', '#abcdef']

function pixel(data: Uint8Array, x: number, y: number) {
  const o = (y * 64 + x) * 4
  return [data[o], data[o + 1], data[o + 2], data[o + 3]]
}

describe('createPaletteTexture', () => {
  const texture = createPaletteTexture(palette)
  const data = texture.image.data as Uint8Array

  it('is 64x64 with nearest filtering, no mipmaps and sRGB', () => {
    expect(texture.image.width).toBe(64)
    expect(texture.image.height).toBe(64)
    expect(texture.magFilter).toBe(NearestFilter)
    expect(texture.minFilter).toBe(NearestFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(SRGBColorSpace)
  })

  it('fills every pixel of each cell with its palette color', () => {
    palette.forEach((hex, i) => {
      const value = parseInt(hex.slice(1), 16)
      const expected = [value >> 16, (value >> 8) & 255, value & 255, 255]
      const x0 = (i % 4) * 16
      const y0 = Math.floor(i / 4) * 16
      for (const [dx, dy] of [[0, 0], [15, 0], [0, 15], [15, 15], [8, 8]]) expect(pixel(data, x0 + dx, y0 + dy)).toEqual(expected)
    })
  })

  it('leaves unused cells black', () => {
    expect(pixel(data, 16 * 3 + 5, 16 * 3 + 5)).toEqual([0, 0, 0, 255])
  })
})

describe.each(samples)('paintAsset $name', (spec) => {
  const asset = buildTestAsset(spec)

  it('names the group and meshes after the asset and parts', () => {
    const group = paintAsset(asset, spec.palette, 'texture')
    expect(group.name).toBe(spec.name)
    expect(group.children.map((child) => child.name)).toEqual(spec.parts.map((part) => part.name))
  })

  it('maps every vertex into its palette cell in texture mode', () => {
    const group = paintAsset(asset, spec.palette, 'texture')
    group.children.forEach((child, i) => {
      const { paletteIndex } = spec.parts[i]
      const mesh = child as Mesh
      const uv = mesh.geometry.getAttribute('uv')
      expect(uv.count).toBe(mesh.geometry.getAttribute('position').count)
      for (let v = 0; v < uv.count; v++) {
        expect(uv.getX(v)).toBeCloseTo(((paletteIndex % 4) + 0.5) / 4)
        expect(uv.getY(v)).toBeCloseTo((Math.floor(paletteIndex / 4) + 0.5) / 4)
      }
      expect(mesh.geometry.getAttribute('color')).toBeUndefined()
    })
    const material = (group.children[0] as Mesh).material
    expect(group.children.every((child) => (child as Mesh).material === material)).toBe(true)
    expect(material).toMatchObject({ flatShading: true, roughness: 1, metalness: 0, vertexColors: false })
    expect((material as { map: unknown }).map).not.toBeNull()
  })

  it('writes linear palette colors in vertex color mode', () => {
    const group = paintAsset(asset, spec.palette, 'vertexColor')
    group.children.forEach((child, i) => {
      const mesh = child as Mesh
      const expected = new Color(spec.palette[spec.parts[i].paletteIndex])
      const color = mesh.geometry.getAttribute('color')
      for (let v = 0; v < color.count; v++) {
        expect(color.getX(v)).toBeCloseTo(expected.r)
        expect(color.getY(v)).toBeCloseTo(expected.g)
        expect(color.getZ(v)).toBeCloseTo(expected.b)
      }
      expect(mesh.geometry.getAttribute('uv')).toBeUndefined()
    })
    const material = (group.children[0] as Mesh).material
    expect(material).toMatchObject({ vertexColors: true, map: null })
  })

  it('does not modify the input geometry', () => {
    paintAsset(asset, spec.palette, 'texture')
    expect(asset.parts.every((part) => part.geometry.getAttribute('uv') === undefined)).toBe(true)
  })

  it('uses smooth shading when asset.smooth is true', () => {
    const smoothGroup = paintAsset({ ...asset, smooth: true }, spec.palette, 'texture')
    const material = (smoothGroup.children[0] as Mesh).material
    expect(material).toMatchObject({ flatShading: false, roughness: 0.58, metalness: 0 })
  })
})

describe('paintAsset baking', () => {
  const knightSpec = assetSpecSchema.parse(knightRaw)
  const knightAsset = buildAsset(knightSpec, defaultSettings)
  const appendageGroups = getAppendageGroups(knightSpec)

  it('bakes each appendage into one mesh with centered local pivot and preserves world bounds', () => {
    const unbaked = paintAsset(knightAsset, knightSpec.palette, 'texture')
    const baked = paintAsset(knightAsset, knightSpec.palette, 'texture', { bake: 'appendages' })

    expect(baked.children.length).toBe(appendageGroups.length)
    expect(baked.children.map((c) => c.name)).toEqual(appendageGroups.map((g) => g.name))

    const unbakedBox = new Box3().setFromObject(unbaked)
    const bakedBox = new Box3().setFromObject(baked)
    expect(bakedBox.min.toArray()).toEqual(unbakedBox.min.toArray().map((v) => expect.closeTo(v, 4)))
    expect(bakedBox.max.toArray()).toEqual(unbakedBox.max.toArray().map((v) => expect.closeTo(v, 4)))

    const leftArm = baked.children.find((c) => c.name === 'LeftArm') as Mesh
    expect(leftArm.userData.baked).toBe(true)
    expect(leftArm.position.length()).toBeGreaterThan(0)
  })

  it('supports selective appendage baking, whole-asset single mesh baking, and vertexColor paletteUv', () => {
    const selective = paintAsset(knightAsset, knightSpec.palette, 'vertexColor', { bake: new Set(['LeftArm', 'Head']) })
    const bakedChildren = selective.children.filter((c) => c.userData.baked)
    expect(bakedChildren.map((c) => c.name)).toEqual(['LeftArm', 'Head'])
    expect(selective.children.length).toBeLessThan(knightSpec.parts.length)

    const headMesh = bakedChildren.find((c) => c.name === 'Head') as Mesh
    expect(headMesh.userData.paletteUv).toBeDefined()
    expect(headMesh.userData.paletteUv.count).toBe(headMesh.geometry.getAttribute('position').count)

    const single = paintAsset(knightAsset, knightSpec.palette, 'texture', { bake: 'single' })
    expect(single.children).toHaveLength(1)
    expect(single.children[0].name).toBe(knightSpec.name)
    expect((single.children[0] as Mesh).geometry.getAttribute('position').count / 3).toBe(knightAsset.triangles)
  })

  it('supports mixed flat and smooth materials across parts', () => {
    const mixedAsset = {
      ...knightAsset,
      parts: knightAsset.parts.map((part, i) => ({ ...part, smooth: i % 2 === 0 })),
    }
    const group = paintAsset(mixedAsset, knightSpec.palette, 'texture')
    const m0 = (group.children[0] as Mesh).material as MeshStandardMaterial
    const m1 = (group.children[1] as Mesh).material as MeshStandardMaterial
    expect(m0.flatShading).toBe(false)
    expect(m1.flatShading).toBe(true)
  })
})
