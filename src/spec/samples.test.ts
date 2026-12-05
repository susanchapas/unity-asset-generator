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
})
