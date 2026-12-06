import { describe, expect, it } from 'vitest'
import { assetSpecSchema } from './schema'

const samples = import.meta.glob<{ default: unknown }>('./samples/*.json', { eager: true })

describe('sample specs', () => {
  it('has eight samples', () => expect(Object.keys(samples)).toHaveLength(8))

  it.each(Object.entries(samples))('%s is valid', (_, mod) => {
    const result = assetSpecSchema.safeParse(mod.default)
    expect(result.error?.issues).toBeUndefined()
  })

  it('rejects a paletteIndex outside the palette', () => {
    const spec = structuredClone(samples['./samples/crate.json'].default) as { parts: { paletteIndex: number }[] }
    spec.parts[0].paletteIndex = 99
    expect(assetSpecSchema.safeParse(spec).success).toBe(false)
  })

  it('validates character assetType and rejects unknown assetType', () => {
    const knight = structuredClone(samples['./samples/knight.json'].default) as { assetType: string }
    expect(assetSpecSchema.safeParse(knight).success).toBe(true)
    knight.assetType = 'vehicle'
    expect(assetSpecSchema.safeParse(knight).success).toBe(false)
  })

  it('enforces per-type part limits (32 for prop, 64 for character)', () => {
    const crate = structuredClone(samples['./samples/crate.json'].default) as {
      assetType: 'prop' | 'character'
      parts: unknown[]
    }
    const basePart = crate.parts[0]
    expect(assetSpecSchema.safeParse({ ...crate, parts: Array.from({ length: 33 }, () => basePart) }).success).toBe(false)
    expect(
      assetSpecSchema.safeParse({ ...crate, assetType: 'character', parts: Array.from({ length: 40 }, () => basePart) }).success,
    ).toBe(true)
    expect(
      assetSpecSchema.safeParse({ ...crate, assetType: 'character', parts: Array.from({ length: 65 }, () => basePart) }).success,
    ).toBe(false)
  })

  it('validates capsule primitive parts', () => {
    const capsuleSpec = {
      name: 'Pill',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Body', primitive: 'capsule', segments: 12, size: [0.3, 0.8, 0.3], position: [0, 0.4, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    }
    expect(assetSpecSchema.safeParse(capsuleSpec).success).toBe(true)
  })

  it('validates lathe primitive parts and enforces profile bounds', () => {
    const makeSpec = (profile: [number, number][]) => ({
      name: 'Pot',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        { name: 'Body', primitive: 'lathe', segments: 12, profile, size: [0.5, 0.8, 0.5], position: [0, 0.4, 0], rotation: [0, 0, 0], paletteIndex: 0 },
      ],
    })
    expect(assetSpecSchema.safeParse(makeSpec([[0.2, 0], [0.5, 0.5], [0.3, 1]])).success).toBe(true)
    expect(assetSpecSchema.safeParse(makeSpec(Array.from({ length: 16 }, (_, i) => [0.3, i / 15]))).success).toBe(true)
    expect(assetSpecSchema.safeParse(makeSpec([[0.3, 0]])).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec(Array.from({ length: 17 }, (_, i) => [0.3, i / 16]))).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec([[-0.1, 0], [0.5, 1]])).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec([[0.2, 0], [1.1, 1]])).success).toBe(false)
  })

  it('validates tube primitive parts and enforces path, radius, and taper bounds', () => {
    const makeSpec = (overrides: Record<string, unknown> = {}) => ({
      name: 'Tail',
      assetType: 'prop',
      palette: ['#ffffff'],
      pivot: 'bottom-center',
      parts: [
        {
          name: 'Tail',
          primitive: 'tube',
          segments: 12,
          path: [[0, 0, 0], [0, 0.5, -0.2], [0, 0.8, 0]],
          radius: 0.15,
          taper: 0.5,
          size: [0.3, 0.8, 0.4],
          position: [0, 0.4, 0],
          rotation: [0, 0, 0],
          paletteIndex: 0,
          ...overrides,
        },
      ],
    })
    expect(assetSpecSchema.safeParse(makeSpec()).success).toBe(true)
    expect(assetSpecSchema.safeParse(makeSpec({ path: Array.from({ length: 12 }, (_, i) => [0, i * 0.1, 0]) })).success).toBe(true)
    expect(assetSpecSchema.safeParse(makeSpec({ path: [[0, 0, 0]] })).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec({ path: Array.from({ length: 13 }, (_, i) => [0, i * 0.1, 0]) })).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec({ radius: 0.01 })).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec({ radius: 0.51 })).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec({ taper: -0.01 })).success).toBe(false)
    expect(assetSpecSchema.safeParse(makeSpec({ taper: 1.01 })).success).toBe(false)
  })
})
