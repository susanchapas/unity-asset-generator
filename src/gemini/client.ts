import type { GenerateRequest, PromptCalibration, ReferenceImage, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'

export function buildGenerateRequest(
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
): GenerateRequest {
  const trimmed = prompt.trim()
  const resolvedCalibration = calibration ?? buildPromptCalibration(trimmed, settings, Boolean(image))
  return {
    prompt: trimmed,
    settings,
    calibration: resolvedCalibration,
    ...(image ? { image } : {}),
  }
}

export async function requestSpec(
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  signal?: AbortSignal,
): Promise<AssetSpec> {
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildGenerateRequest(prompt, settings, image, calibration)),
    ...(signal ? { signal } : {}),
  })
  const body: unknown = await res.json().catch(() => null)

  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `Request failed (${res.status})`)
  return assetSpecSchema.parse(body)
}
