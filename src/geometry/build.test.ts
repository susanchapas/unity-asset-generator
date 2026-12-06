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

  it('builds lathe and tube parts fitted to size with smooth crease normals and budget reduction', () => {
    const spec: AssetSpec = {
      name: 'Teapot',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        {
          name: 'Pot',
          primitive: 'lathe',
          segments: 24,
          profile: [[0.4, 0], [0.4, 1]],
          size: [0.8, 1.0, 0.8],
          position: [0, 0.5, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
        {
          name: 'Spout',
          primitive: 'tube',
          segments: 24,
          path: [[0, 0, 0], [0.3, 0.2, 0], [0.5, 0.5, 0]],
          radius: 0.15,
          taper: 0.5,
          size: [0.5, 0.6, 0.3],
          position: [0.5, 0.5, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
      ],
    }

    const desktop = buildAsset(spec, settingsFor({ platform: 'desktop', roundness: 0.7 }))
    expect(desktop.smooth).toBe(true)
    expect(desktop.parts).toHaveLength(2)
    const expectedSizes: [number, number, number][] = [
      [0.8, 1.0, 0.8],
      [0.5, 0.6, 0.3],
    ]
    desktop.parts.forEach(({ geometry }, i) => {
      expect(geometry.index).toBeNull()
      expect(Object.keys(geometry.attributes).sort()).toEqual(['normal', 'position'])
      geometry.computeBoundingBox()
      const size = geometry.boundingBox!.getSize(new Vector3())
      expect(size.toArray()).toEqual(expectedSizes[i].map((v) => expect.closeTo(v)))
    })

    const potPos = desktop.parts[0].geometry.getAttribute('position')
    const potNorm = desktop.parts[0].geometry.getAttribute('normal')
    const capNormals = new Set<string>()
    for (let i = 0; i < potPos.count; i++) {
      if (potPos.getY(i) > 0.99 && Math.abs(potNorm.getY(i)) > 0.9) {
        capNormals.add([potNorm.getX(i), potNorm.getY(i), potNorm.getZ(i)].map((v) => v.toFixed(2)).join())
      }
    }
    expect(capNormals.has('0.00,1.00,0.00')).toBe(true)

    const mobile = buildAsset(spec, settingsFor({ platform: 'mobile' }))
    expect(mobile.triangles).toBeLessThanOrEqual(500)
    expect(mobile.triangles).toBeLessThan(desktop.triangles)
  })

  it('guards zero-radius lathe, zero-extent fitToSize, and degenerate tube paths', () => {
    const spec: AssetSpec = {
      name: 'Degenerate',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'center',
      parts: [
        {
          name: 'ZeroRadius',
          primitive: 'lathe',
          segments: 8,
          profile: [[0, 0], [0, 1]],
          size: [0.2, 0.5, 0.2],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
        {
          name: 'FlatDisc',
          primitive: 'lathe',
          segments: 8,
          profile: [[0.2, 0.5], [0.8, 0.5]],
          size: [0.6, 0.2, 0.6],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
        {
          name: 'ZeroTube',
          primitive: 'tube',
          segments: 8,
          path: [[0, 0, 0], [0, 0, 0]],
          radius: 0.1,
          taper: 0.5,
          size: [0.3, 0.3, 0.3],
          position: [1, 0, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
        },
      ],
    }

    const asset = buildAsset(spec, settingsFor({ roundness: 0.3 }))
    expect(asset.smooth).toBe(false)
    for (const { geometry } of asset.parts) {
      const pos = geometry.getAttribute('position')
      expect(pos.count).toBeGreaterThan(0)
      for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i])).toBe(true)
    }
  })

  it('builds torus horizontally in XZ plane by default', () => {
    const spec: AssetSpec = {
      name: 'Ring',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Ring', primitive: 'torus', segments: 16, tube: 0.2, size: [0.4, 0.04, 0.4], position: [0, 0.02, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }
    const { geometry } = buildAsset(spec, settingsFor()).parts[0]
    geometry.computeBoundingBox()
    const size = geometry.boundingBox!.getSize(new Vector3())
    expect(size.toArray()).toEqual([0.4, 0.04, 0.4].map((v) => expect.closeTo(v)))
    const pos = geometry.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      expect(Math.hypot(pos.getX(i), pos.getZ(i))).toBeGreaterThan(0.1)
    }
  })

  it('preserves more triangles on large hero parts than tiny details under tight budget', () => {
    const spec: AssetSpec = {
      name: 'Weighted',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Hero', primitive: 'cylinder', segments: 20, taper: 1, size: [0.8, 0.2, 0.8], position: [0, 0.1, 0], rotation: [0, 0, 0], paletteIndex: 0 },
        ...Array.from({ length: 10 }, (_, i) => ({
          name: `Tiny${i}`,
          primitive: 'sphere' as const,
          segments: 20,
          size: [0.05, 0.05, 0.05] as [number, number, number],
          position: [i * 0.1, 0.25, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          paletteIndex: 0,
        })),
      ],
    }
    const asset = buildAsset(spec, settingsFor({ platform: 'mobile' }))
    expect(asset.triangles).toBeLessThanOrEqual(500)
    const heroTris = asset.parts[0].geometry.getAttribute('position').count / 3
    const tinyTris = asset.parts[1].geometry.getAttribute('position').count / 3
    expect(heroTris).toBeGreaterThan(tinyTris)
  })
})
