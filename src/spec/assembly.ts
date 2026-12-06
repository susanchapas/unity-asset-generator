import { z } from 'zod'
import { assetTypeSchema, maxPartsByAssetType } from './schema.ts'

export const sides = ['top', 'bottom', 'front', 'back', 'left', 'right', 'center'] as const
export const sideSchema = z.enum(sides)
export type Side = z.infer<typeof sideSchema>

export const axes = ['x', 'y', 'z'] as const
export const axisSchema = z.enum(axes)
export type Axis = z.infer<typeof axisSchema>

const vec3 = z.tuple([z.number(), z.number(), z.number()])
const size = z.tuple([z.number().min(0.01).max(10), z.number().min(0.01).max(10), z.number().min(0.01).max(10)])
const segments = z.int().min(3).max(64)

export const attachSchema = z.object({
  parent: z.string().min(1).max(40),
  side: sideSchema,
  at: z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1)]).optional(),
  embed: z.number().min(0).max(1).optional(),
  align: z.enum(['surface', 'world']).optional(),
})

export type AttachSpec = z.infer<typeof attachSchema>

const assemblyPartBase = {
  name: z.string().min(1).max(40),
  size,
  axis: axisSchema.optional(),
  tilt: vec3.optional(),
  paletteIndex: z.int().min(0),
  mirror: z.boolean().optional(),
  attach: attachSchema.optional(),
}

export const assemblyPartSchema = z.discriminatedUnion('primitive', [
  z.object({ ...assemblyPartBase, primitive: z.literal('box') }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('cylinder'),
    segments: segments.optional(),
    taper: z.number().min(0).max(1).optional(),
  }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('capsule'),
    segments: segments.optional(),
  }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('sphere'),
    segments: segments.optional(),
  }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('torus'),
    segments: segments.optional(),
    tube: z.number().min(0.05).max(0.5).optional(),
  }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('lathe'),
    segments: segments.optional(),
    profile: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).min(2).max(16),
  }),
  z.object({
    ...assemblyPartBase,
    primitive: z.literal('tube'),
    segments: segments.optional(),
    path: z.array(vec3).min(2).max(12),
    radius: z.number().min(0.02).max(0.5).optional(),
    taper: z.number().min(0).max(1).optional(),
  }),
])

export type AssemblyPart = z.infer<typeof assemblyPartSchema>

export const assemblySpecSchema = z
  .object({
    name: z.string().min(1).max(40),
    assetType: assetTypeSchema,
    palette: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1).max(16),
    pivot: z.enum(['bottom-center', 'center']),
    parts: z.array(assemblyPartSchema).min(1).max(64),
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
      if (part.paletteIndex >= spec.palette.length) {
        ctx.addIssue({ code: 'custom', path: ['parts', i, 'paletteIndex'], message: 'paletteIndex is out of palette range' })
      }
    })
  })

export type AssemblySpec = z.infer<typeof assemblySpecSchema>

const namedColors: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  pink: '#ffc0cb',
  gold: '#ffd700',
  brown: '#8b4513',
  tan: '#d2b48c',
  beige: '#f5f5dc',
  cream: '#fffdd0',
  gray: '#808080',
  grey: '#808080',
  orange: '#ffa500',
  purple: '#800080',
  silver: '#c0c0c0',
  ivory: '#fffff0',
  maroon: '#800000',
  navy: '#000080',
  teal: '#008080',
  cyan: '#00ffff',
  lime: '#00ff00',
  coral: '#ff7f50',
  peach: '#ffdab9',
  mint: '#98ff98',
  lavender: '#e6e6fa',
  crimson: '#dc143c',
}

function expandShortHex(hex: string) {
  return hex.length === 3 ? `#${hex.replace(/./g, (c) => c + c)}` : `#${hex}`
}

export function normalizeHex(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  const named = namedColors[trimmed.toLowerCase()]
  if (named) return named
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed
  const bare = trimmed.replace(/^(?:#|0x)/i, '')
  if (/^[0-9a-f]{3}$/i.test(bare) || /^[0-9a-f]{6}$/i.test(bare)) return expandShortHex(bare)
  if (/^[0-9a-f]{8}$/i.test(bare)) return `#${bare.slice(0, 6)}`
  const rgb = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i)
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`
  const embedded = trimmed.match(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/i)
  if (!embedded) return value
  const hex = embedded[1]
  return hex.length === 8 ? `#${hex.slice(0, 6)}` : expandShortHex(hex)
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function normalizeAttach(raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) return raw
  const record = raw as Record<string, unknown>
  const normalized: Record<string, unknown> = {
    parent: record.parent,
    side: record.side,
  }
  if (Array.isArray(record.at)) {
    normalized.at = record.at.map((n) => (typeof n === 'number' && Number.isFinite(n) ? clamp(n, -1, 1) : n))
  }
  if (typeof record.embed === 'number' && Number.isFinite(record.embed)) {
    normalized.embed = clamp(record.embed, 0, 1)
  } else if (record.embed !== undefined && record.embed !== null) {
    normalized.embed = record.embed
  }
  if (record.align !== undefined && record.align !== null) {
    normalized.align = record.align
  }
  return normalized
}

const assemblyOptionalFields: Record<string, Record<string, unknown>> = {
  box: {},
  cylinder: { segments: 12, taper: 1 },
  capsule: { segments: 12 },
  sphere: { segments: 12 },
  torus: { segments: 12, tube: 0.25 },
  lathe: { segments: 12, profile: undefined },
  tube: { segments: 12, path: undefined, radius: 0.1, taper: 1 },
}

function normalizeAssemblyPart(part: unknown): unknown {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return part
  const record = part as Record<string, unknown>
  const fields = typeof record.primitive === 'string' ? assemblyOptionalFields[record.primitive] : undefined
  if (!fields) return part
  const normalized: Record<string, unknown> = {
    name: record.name,
    primitive: record.primitive,
    size: record.size,
    paletteIndex: record.paletteIndex,
  }
  if (record.axis !== undefined && record.axis !== null) normalized.axis = record.axis
  if (record.tilt !== undefined && record.tilt !== null) normalized.tilt = record.tilt
  if (record.mirror !== undefined && record.mirror !== null) normalized.mirror = record.mirror
  const attach = normalizeAttach(record.attach)
  if (attach !== undefined) normalized.attach = attach
  for (const [key, fallback] of Object.entries(fields)) {
    const val = record[key] ?? fallback
    if (val !== undefined) normalized[key] = val
  }
  return normalized
}

export function normalizeAssemblySpec(json: unknown): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json
  const record = json as Record<string, unknown>
  return {
    ...record,
    ...(Array.isArray(record.palette) ? { palette: record.palette.map(normalizeHex) } : {}),
    ...(Array.isArray(record.parts) ? { parts: record.parts.map(normalizeAssemblyPart) } : {}),
  }
}
