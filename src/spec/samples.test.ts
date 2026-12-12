import { describe, expect, it } from 'vitest'
import { assetSpecSchema } from './schema'

const samples = import.meta.glob<{ default: unknown }>('./samples/*.json', { eager: true })

describe('sample specs', () => {
  it('has ten samples', () => expect(Object.keys(samples)).toHaveLength(10))

  it.each(Object.entries(samples))('%s is valid', (_, mod) => {
    const result = assetSpecSchema.safeParse(mod.default)
    expect(result.error?.issues).toBeUndefined()
  })

  it('rejects a paletteIndex outside the palette', () => {
    const spec = structuredClone(samples['./samples/crate.json'].default) as { parts: { paletteIndex: number }[] }
    spec.parts[0].paletteIndex = 99
    expect(assetSpecSchema.safeParse(spec).success).toBe(false)
  })

  it('normalizes loose hex colors and rejects non-hex colors', () => {
    const spec = structuredClone(samples['./samples/crate.json'].default) as { palette: string[] }
    spec.palette = ['#ABC', 'a86636', '#a86636ff', ' #713D22 ', '#d97d38 (wood)', '#d97d38struct', 'warm tan: #a86636']
    expect(assetSpecSchema.parse(spec).palette).toEqual(['#aabbcc', '#a86636', '#a86636', '#713d22', '#d97d38', '#d97d38', '#a86636'])
    for (const bad of ['red', '#12345', '#1234567']) {
      spec.palette = [bad]
      expect(assetSpecSchema.safeParse(spec).success).toBe(false)
    }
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
