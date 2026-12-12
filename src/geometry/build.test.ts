import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { assetBudgets, defaultSettings, getPlatformBudget, platformBudgets, type Settings } from '../spec/contracts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema'
import { buildAsset, mergeParts } from '.'

const samples = import.meta.glob<{ default: unknown }>('../spec/samples/*.json', { eager: true })
const specs = Object.entries(samples).map(([path, mod]) => [path, assetSpecSchema.parse(mod.default)] as const)
const platforms = Object.keys(platformBudgets) as Settings['platform'][]
const settingsFor = (overrides: Partial<Settings> = {}): Settings => ({ ...defaultSettings, ...overrides })

const boxSpec = (): AssetSpec => ({
  name: 'Box',
  assetType: 'prop',
  palette: ['#ffffff'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Box', primitive: 'box', size: [1, 2, 3], position: [4, 5, 6], rotation: [0, 0, 0], paletteIndex: 0 },
  ],
})

const positions = (spec: AssetSpec, settings: Settings) =>
  buildAsset(spec, settings).parts.map((part) => Array.from(part.geometry.getAttribute('position').array))

describe.each(specs)('%s', (_, spec) => {
  it.each(platforms)('builds within budget on %s', (platform) => {
    const asset = buildAsset(spec, settingsFor({ platform, roundness: 1, detail: 1 }))
    expect(asset.budget).toBe(getPlatformBudget(platform, spec.assetType))
    expect(asset.triangles).toBeLessThanOrEqual(asset.budget)
    const total = asset.parts.reduce((sum, part) => sum + part.geometry.getAttribute('position').count / 3, 0)
    expect(total).toBe(asset.triangles)
  })

  it('has bottom-center pivot', () => {
    const { parts } = buildAsset(spec, settingsFor())
    const bounds = new Box3()
    for (const { geometry } of parts) {
      geometry.computeBoundingBox()
      bounds.union(geometry.boundingBox!)
    }
    expect(bounds.min.y).toBeCloseTo(0)
    expect((bounds.min.x + bounds.max.x) / 2).toBeCloseTo(0)
    expect((bounds.min.z + bounds.max.z) / 2).toBeCloseTo(0)
  })

  it('has non-indexed geometry with normals and no uv or color', () => {
    for (const { geometry } of buildAsset(spec, settingsFor()).parts) {
      expect(geometry.index).toBeNull()
      expect(Object.keys(geometry.attributes).sort()).toEqual(['normal', 'position'])
    }
  })

  it('merges into one geometry', () => {
    const asset = buildAsset(spec, settingsFor())
    expect(mergeParts(asset.parts).getAttribute('position').count / 3).toBe(asset.triangles)
  })
})

describe('buildAsset', () => {
  const [, rock] = specs.find(([path]) => path.includes('rock'))!

  it('is deterministic', () => {
    const settings = settingsFor({ jitter: 1, seed: 7 })
    expect(positions(rock, settings)).toEqual(positions(rock, settings))
  })

  it('differs with another seed when jitter is above 0', () => {
    expect(positions(rock, settingsFor({ jitter: 1, seed: 1 }))).not.toEqual(positions(rock, settingsFor({ jitter: 1, seed: 2 })))
  })

  it('ignores the seed when jitter is 0', () => {
    expect(positions(rock, settingsFor({ jitter: 0, seed: 1 }))).toEqual(positions(rock, settingsFor({ jitter: 0, seed: 2 })))
  })

  it('builds a plain box with 12 triangles at roundness 0', () => {
    expect(buildAsset(boxSpec(), settingsFor({ roundness: 0 })).triangles).toBe(12)
  })

  it('chamfers a box at roundness 1', () => {
    expect(buildAsset(boxSpec(), settingsFor({ roundness: 1 })).triangles).toBeGreaterThan(12)
  })

  it('fits the part to its size before jitter', () => {
    const spec = boxSpec()
    spec.parts[0].rotation = [0, 0, 0]
    const { geometry } = buildAsset(spec, settingsFor({ jitter: 0, roundness: 1 })).parts[0]
    geometry.computeBoundingBox()
    const size = geometry.boundingBox!.getSize(new Vector3())
    expect(size.toArray()).toEqual([1, 2, 3].map((v) => expect.closeTo(v)))
  })

  it('keeps shared vertices together under jitter', () => {
    const { geometry } = buildAsset(boxSpec(), settingsFor({ jitter: 1 })).parts[0]
    const position = geometry.getAttribute('position')
    const groups = new Map<string, Set<string>>()
    const source = buildAsset(boxSpec(), settingsFor({ jitter: 0 })).parts[0].geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) {
      const key = [source.getX(i), source.getY(i), source.getZ(i)].map((v) => v.toFixed(3)).join()
      const moved = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(3)).join()
      groups.set(key, (groups.get(key) ?? new Set()).add(moved))
    }
    expect([...groups.values()].every((moved) => moved.size === 1)).toBe(true)
  })

  it('lowers segments to meet a tight budget', () => {
    const spec = boxSpec()
    spec.parts = [0, 1, 2].map((i) => ({
      name: `Ball${i}`,
      primitive: 'sphere',
      segments: 32,
      size: [1, 1, 1],
      position: [i, 0, 0],
      rotation: [0, 0, 0],
      paletteIndex: 0,
    }))
    expect(buildAsset(spec, settingsFor({ platform: 'hero' })).triangles).toBeGreaterThan(500)
    expect(buildAsset(spec, settingsFor({ platform: 'mobile' })).triangles).toBeLessThanOrEqual(500)
  })

  it('uses asset-type platform budgets for prop and character specs', () => {
    const prop = boxSpec()
    const character: AssetSpec = { ...boxSpec(), assetType: 'character' }
    for (const platform of platforms) {
      expect(buildAsset(prop, settingsFor({ platform })).budget).toBe(assetBudgets.prop[platform])
      expect(buildAsset(character, settingsFor({ platform })).budget).toBe(assetBudgets.character[platform])
    }
  })

  it('builds a capsule fitted to its size and lowers segments under tight budget', () => {
    const spec: AssetSpec = {
      name: 'Capsule',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Body', primitive: 'capsule', segments: 32, size: [0.4, 1.2, 0.4], position: [0, 0.6, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }
    const desktop = buildAsset(spec, settingsFor({ platform: 'desktop' }))
    desktop.parts[0].geometry.computeBoundingBox()
    const size = desktop.parts[0].geometry.boundingBox!.getSize(new Vector3())
    expect(size.toArray()).toEqual([0.4, 1.2, 0.4].map((v) => expect.closeTo(v)))

    const mobile = buildAsset(spec, settingsFor({ platform: 'mobile' }))
    expect(mobile.triangles).toBeLessThanOrEqual(500)
    expect(mobile.triangles).toBeLessThan(desktop.triangles)
  })

  it('computes smooth normals when roundness >= 0.5 and flat normals when roundness < 0.5', () => {
    const spec: AssetSpec = {
      name: 'Ball',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Ball', primitive: 'sphere', segments: 12, size: [1, 1, 1], position: [0, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'Rod', primitive: 'cylinder', segments: 12, taper: 1, size: [0.5, 1, 0.5], position: [1, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }

    const flatAsset = buildAsset(spec, settingsFor({ roundness: 0.49 }))
    expect(flatAsset.smooth).toBe(false)

    const smoothAsset = buildAsset(spec, settingsFor({ roundness: 0.5 }))
    expect(smoothAsset.smooth).toBe(true)

    // On a smooth sphere, shared vertices across triangles share the same averaged normal.
    const pos = smoothAsset.parts[0].geometry.getAttribute('position')
    const norm = smoothAsset.parts[0].geometry.getAttribute('normal')
    const byPos = new Map<string, string[]>()
    for (let i = 0; i < pos.count; i++) {
      const pKey = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => v.toFixed(4)).join()
      const nKey = [norm.getX(i), norm.getY(i), norm.getZ(i)].map((v) => v.toFixed(3)).join()
      byPos.set(pKey, [...(byPos.get(pKey) ?? []), nKey])
    }
    expect([...byPos.values()].every((norms) => new Set(norms).size === 1)).toBe(true)

    // On a smooth cylinder, flat cap vertices keep sharp normals distinct from side wall normals.
    const cylPos = smoothAsset.parts[1].geometry.getAttribute('position')
    const cylNorm = smoothAsset.parts[1].geometry.getAttribute('normal')
    const capNormals = new Set<string>()
    for (let i = 0; i < cylPos.count; i++) {
      if (cylPos.getY(i) > 0.99 && Math.abs(cylNorm.getY(i)) > 0.9) {
        capNormals.add([cylNorm.getX(i), cylNorm.getY(i), cylNorm.getZ(i)].map((v) => v.toFixed(2)).join())
      }
    }
    expect(capNormals.has('0.00,1.00,0.00')).toBe(true)
  })

  it('decimates high-density tiny parts before large focal parts under tight budgets', () => {
    const spec: AssetSpec = {
      name: 'HeroHead',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Head', primitive: 'sphere', segments: 18, size: [0.4, 0.4, 0.4], position: [0, 0.2, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'EyeHighlight', primitive: 'sphere', segments: 18, size: [0.02, 0.02, 0.02], position: [0, 0.2, 0.2], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }
    const mobile = buildAsset(spec, settingsFor({ platform: 'mobile', detail: 0.75 }))
    const headTris = mobile.parts[0].geometry.getAttribute('position').count / 3
    const eyeTris = mobile.parts[1].geometry.getAttribute('position').count / 3
    expect(mobile.triangles).toBeLessThanOrEqual(mobile.budget)
    expect(headTris).toBeGreaterThan(eyeTris)
  })

  it('applies per-part detail, roundness, jitter, and seed overrides without affecting siblings', () => {
    const baseSpec: AssetSpec = {
      name: 'TwoParts',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'SphereA', primitive: 'sphere', segments: 12, size: [1, 1, 1], position: [-1, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'SphereB', primitive: 'sphere', segments: 12, size: [1, 1, 1], position: [1, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'BoxA', primitive: 'box', size: [1, 1, 1], position: [3, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        { name: 'BoxB', primitive: 'box', size: [1, 1, 1], position: [5, 0.5, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }

    const base = buildAsset(baseSpec, settingsFor({ detail: 0.5, roundness: 0, jitter: 0, seed: 1 }))
    const overriddenSpec: AssetSpec = {
      ...baseSpec,
      parts: [
        { ...baseSpec.parts[0], detail: 1, roundness: 1, jitter: 0.5, seed: 99 },
        baseSpec.parts[1],
        { ...baseSpec.parts[2], roundness: 1 },
        baseSpec.parts[3],
      ],
    }
    const edited = buildAsset(overriddenSpec, settingsFor({ detail: 0.5, roundness: 0, jitter: 0, seed: 1 }))

    expect(edited.parts[0].geometry.getAttribute('position').count).toBeGreaterThan(
      base.parts[0].geometry.getAttribute('position').count,
    )
    expect(edited.parts[1].geometry.getAttribute('position').count).toBe(
      base.parts[1].geometry.getAttribute('position').count,
    )
    expect(edited.parts[0].smooth).toBe(true)
    expect(edited.parts[1].smooth).toBe(false)
    // BoxA is chamfered (more than 12 tris), BoxB stays plain 12 tris
    expect(edited.parts[2].geometry.getAttribute('position').count / 3).toBeGreaterThan(12)
    expect(edited.parts[3].geometry.getAttribute('position').count / 3).toBe(12)

    // Changing seed on SphereA changes SphereA jittered vertices without touching SphereB's shape
    const reseededSpec: AssetSpec = {
      ...overriddenSpec,
      parts: [{ ...overriddenSpec.parts[0], seed: 100 }, ...overriddenSpec.parts.slice(1)],
    }
    const reseeded = buildAsset(reseededSpec, settingsFor({ detail: 0.5, roundness: 0, jitter: 0, seed: 1 }))
    const relative = (geometry: AssetSpec extends never ? never : (typeof edited.parts)[0]['geometry'], pivot: [number, number, number]) => {
      const pos = geometry.getAttribute('position')
      const out: number[] = []
      for (let i = 0; i < pos.count; i++) {
        out.push(
          Number((pos.getX(i) - pivot[0]).toFixed(5)) || 0,
          Number((pos.getY(i) - pivot[1]).toFixed(5)) || 0,
          Number((pos.getZ(i) - pivot[2]).toFixed(5)) || 0,
        )
      }
      return out
    }
    expect(relative(reseeded.parts[0].geometry, reseeded.pivotOffset)).not.toEqual(
      relative(edited.parts[0].geometry, edited.pivotOffset),
    )
    expect(relative(reseeded.parts[1].geometry, reseeded.pivotOffset)).toEqual(
      relative(edited.parts[1].geometry, edited.pivotOffset),
    )
  })
})
