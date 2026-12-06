import type { GenerateRequest, PromptCalibration, ReferenceImage, RefineContext, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'

export function buildGenerateRequest(
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  refine?: RefineContext,
): GenerateRequest {
  const trimmed = prompt.trim()
  const resolvedCalibration = calibration ?? buildPromptCalibration(trimmed, settings, Boolean(image))
  return {
    prompt: trimmed,
    settings,
    calibration: resolvedCalibration,
    ...(image ? { image } : {}),
    ...(refine ? { refine } : {}),
  }
}

export async function requestSpec(
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  signal?: AbortSignal,
  refine?: RefineContext,
): Promise<AssetSpec> {
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildGenerateRequest(prompt, settings, image, calibration, refine)),
    ...(signal ? { signal } : {}),
  })
  const body: unknown = await res.json().catch(() => null)

  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `Request failed (${res.status})`)
  return assetSpecSchema.parse(body)
}
