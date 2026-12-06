import type { BufferGeometry } from 'three'
import { z } from 'zod'
import { assemblySpecSchema } from './assembly.ts'
import { assetSpecSchema, type AssetType } from './schema.ts'

/** Maximum triangles per asset for each platform preset (prop defaults). */
export const platformBudgets = { mobile: 500, desktop: 2000, hero: 8000 } as const

export const assetBudgets: Record<AssetType, Record<keyof typeof platformBudgets, number>> = {
  prop: platformBudgets,
  character: { mobile: 1500, desktop: 4000, hero: 12000 },
}

export function getPlatformBudget(platform: keyof typeof platformBudgets, assetType: AssetType = 'prop'): number {
  return assetBudgets[assetType][platform]
}

export const settingsSchema = z.object({
  /** 0 to 1. 0.5 keeps spec segment counts; lower reduces them, higher increases them. */
  detail: z.number().min(0).max(1),
  platform: z.enum(['mobile', 'desktop', 'hero']),
  /** 0 to 1. Chamfer on box edges, and a hint to Gemini to prefer rounded shapes. */
  roundness: z.number().min(0).max(1),
  /** 0 to 1. Vertex jitter amplitude; 1 moves vertices up to 5% of the part's smallest size. */
  jitter: z.number().min(0).max(1),
  /** Palette style hint for Gemini. */
  paletteStyle: z.enum(['auto', 'warm', 'cool', 'pastel', 'muted']),
  seed: z.int().min(0).max(2 ** 31 - 1),
  materialMode: z.enum(['texture', 'vertexColor']),
})

export type Settings = z.infer<typeof settingsSchema>

export const promptCalibrationSchema = z.object({
  platform: settingsSchema.shape.platform,
  seed: settingsSchema.shape.seed,
  directives: z.object({
    detail: z.string().min(1).max(300),
    roundness: z.string().min(1).max(300),
    surface: z.string().min(1).max(300),
    palette: z.string().min(1).max(300),
    material: z.string().min(1).max(300),
    platform: z.string().min(1).max(300),
  }),
  tags: z.object({
    detail: z.string().min(1).max(40),
    roundness: z.string().min(1).max(40),
    surface: z.string().min(1).max(40),
    palette: z.string().min(1).max(40),
    material: z.string().min(1).max(40),
  }),
  calibratedPrompt: z.string().min(1).max(4000),
})

export type PromptCalibration = z.infer<typeof promptCalibrationSchema>

export const referenceImageSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  /** Base64 image bytes, without the data URL prefix. */
  data: z.base64().max(4_000_000),
})

export type ReferenceImage = z.infer<typeof referenceImageSchema>

export const refineContextSchema = z.object({
  spec: assetSpecSchema,
  assembly: assemblySpecSchema.optional(),
  snapshot: referenceImageSchema,
})

export type RefineContext = z.infer<typeof refineContextSchema>

export const aiAttemptSchema = z.object({
  attempt: z.int().min(1),
  text: z.string(),
  reasoning: z.string().optional(),
  finishReason: z.string().optional(),
  problem: z.string().optional(),
})

export type AiAttempt = z.infer<typeof aiAttemptSchema>

export const generatedAssetSchema = z.object({
  spec: assetSpecSchema,
  assembly: assemblySpecSchema,
  attempts: z.array(aiAttemptSchema).optional(),
})

export type GeneratedAsset = z.infer<typeof generatedAssetSchema>

export const generateRequestSchema = z
  .object({
    prompt: z.string().trim().max(500),
    settings: settingsSchema,
    calibration: promptCalibrationSchema.optional(),
    image: referenceImageSchema.optional(),
    refine: refineContextSchema.optional(),
  })
  .refine((body) => Boolean(body.prompt || body.image || body.refine), 'Enter a prompt, attach a reference image, or refine the current asset')
  .refine(
    (body) =>
      !body.calibration ||
      (body.calibration.platform === body.settings.platform &&
        body.calibration.seed === body.settings.seed),
    'Calibration must match settings platform and seed',
  )

export type GenerateRequest = z.infer<typeof generateRequestSchema>

export const defaultSettings: Settings = {
  detail: 0.5,
  platform: 'desktop',
  roundness: 0.7,
  jitter: 0,
  paletteStyle: 'auto',
  seed: 1,
  materialMode: 'texture',
}

export interface BuiltPart {
  name: string
  paletteIndex: number
  /** Non-indexed, flat or crease-smoothed normals, in asset space with the pivot applied. No uv or color attributes. */
  geometry: BufferGeometry
}

export interface BuiltAsset {
  name: string
  parts: BuiltPart[]
  triangles: number
  budget: number
  /** Translation applied to every part so the pivot sits at the origin. */
  pivotOffset: [number, number, number]
  /** True when roundness >= 0.5 so curved primitives render smoothly. */
  smooth?: boolean
}
