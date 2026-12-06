import { z } from 'zod'
import { aiAttemptSchema, generatedAssetSchema, type AiAttempt, type GeneratedAsset, type GenerateRequest, type PromptCalibration, type ReferenceImage, type RefineContext, type Settings } from '../spec/contracts.ts'
import { buildPromptCalibration } from './calibration.ts'

export class RequestSpecError extends Error {
  attempts?: AiAttempt[]

  constructor(message: string, attempts?: AiAttempt[]) {
    super(message)
    this.name = 'RequestSpecError'
    this.attempts = attempts
  }
}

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
): Promise<GeneratedAsset> {
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildGenerateRequest(prompt, settings, image, calibration, refine)),
    ...(signal ? { signal } : {}),
  })
  const body: unknown = await res.json().catch(() => null)

  if (!res.ok) {
    const message = (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`
    const parsed = z.array(aiAttemptSchema).safeParse((body as { attempts?: unknown } | null)?.attempts)
    throw new RequestSpecError(message, parsed.success ? parsed.data : undefined)
  }
  return generatedAssetSchema.parse(body)
}
