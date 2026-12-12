import { z } from 'zod'

/** Meters, Y-up, right-handed (three.js / glTF). Export converts to Unity. */
const vec3 = z.tuple([z.number(), z.number(), z.number()])
const size = z.tuple([z.number().min(0.01).max(10), z.number().min(0.01).max(10), z.number().min(0.01).max(10)])
const position = z.tuple([z.number().min(-10).max(10), z.number().min(-10).max(10), z.number().min(-10).max(10)])
const segments = z.int().min(3).max(64)

const partBase = {
  name: z.string().min(1).max(40),
  /** Bounding box [x, y, z] of the part before rotation. */
  size,
  /** Center of the part's bounding box, relative to the asset origin. */
  position,
  /** Euler angles in degrees, XYZ order. */
  rotation: vec3,
  paletteIndex: z.int().min(0),
  appendage: z.string().min(1).max(40).optional(),
  detail: z.number().min(0).max(1).optional(),
  roundness: z.number().min(0).max(1).optional(),
  jitter: z.number().min(0).max(1).optional(),
  seed: z.int().min(0).max(2 ** 31 - 1).optional(),
}

export const partSchema = z.discriminatedUnion('primitive', [
  z.object({ ...partBase, primitive: z.literal('box') }),
  z.object({
    ...partBase,
    primitive: z.literal('cylinder'),
    /** Radial segment count before the detail slider scales it. */
    segments,
    /** Top radius as a fraction of the bottom radius. 0 makes a cone. */
    taper: z.number().min(0).max(1),
  }),
  z.object({
    ...partBase,
    primitive: z.literal('capsule'),
    /** Radial segment count before the detail slider scales it. */
    segments,
  }),
  z.object({ ...partBase, primitive: z.literal('sphere'), segments }),
  z.object({
    ...partBase,
    primitive: z.literal('torus'),
    segments,
    /** Tube radius as a fraction of the outer radius. Ring lies in the XY plane. */
    tube: z.number().min(0.05).max(0.5),
  }),
])

export const assetTypes = ['prop', 'character'] as const
export const assetTypeSchema = z.enum(assetTypes)
export type AssetType = z.infer<typeof assetTypeSchema>
export const maxPartsByAssetType: Record<AssetType, number> = { prop: 32, character: 64 }

/** Accepts #rgb, #rrggbb, #rrggbbaa, 0xrrggbb, rgb/rgba, with or without "#", and annotated hex values, normalizing to lowercase #rrggbb. */
const hexColorSchema = z
  .string()
  .describe('6-digit hex color, e.g. "#a86636"')
  .transform((value) => {
    const trimmed = value.trim()
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(trimmed)
    if (rgb) {
      return `#${[rgb[1], rgb[2], rgb[3]].map((c) => Math.min(255, Math.max(0, Number(c))).toString(16).padStart(2, '0')).join('')}`
    }
    const hex = trimmed.replace(/^(?:#|0x)/i, '').toLowerCase()
    if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join('')}`
    if (/^[0-9a-f]{8}$/.test(hex)) return `#${hex.slice(0, 6)}`
    const embedded = /(?:^|[^0-9a-f])(?:#|0x)([0-9a-f]{6})(?:[0-9a-f]{2})?(?![0-9a-f])/i.exec(trimmed)
    if (embedded) return `#${embedded[1].toLowerCase()}`
    return `#${hex}`
  })
  .pipe(z.string().regex(/^#[0-9a-f]{6}$/))

export const assetSpecSchema = z
  .object({
    name: z.string().min(1).max(40),
    assetType: assetTypeSchema,
    /** Up to 16 colors, one per 16×16 cell of the 64×64 palette texture. */
    palette: z.array(hexColorSchema).min(1).max(16),
    /** Where the asset origin sits on its combined bounding box. */
    pivot: z.enum(['bottom-center', 'center']),
    parts: z.array(partSchema).min(1).max(64),
  })
  .superRefine((spec, ctx) => {
    const maxParts = maxPartsByAssetType[spec.assetType]
    if (spec.parts.length > maxParts) {
      ctx.addIssue({
        code: 'custom',
        path: ['parts'],
        message: `At most ${maxParts} parts are allowed for ${spec.assetType} assets`,
      })
    }
    spec.parts.forEach((part, i) => {
      if (part.paletteIndex >= spec.palette.length)
        ctx.addIssue({ code: 'custom', path: ['parts', i, 'paletteIndex'], message: 'paletteIndex is out of palette range' })
    })
  })

export type Part = z.infer<typeof partSchema>
export type AssetSpec = z.infer<typeof assetSpecSchema>
