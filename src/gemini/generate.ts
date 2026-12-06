import { ThinkingLevel, type Content, type GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import type { PromptCalibration, ReferenceImage, RefineContext, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'
import { buildSystemPrompt } from './prompt.ts'

export const model = 'gemini-3.5-flash'

/** Gemini rejects schemas with many bounds, so Zod enforces them after the response instead. */
const unsupported = new Set(['$schema', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern'])

export const responseJsonSchema = JSON.parse(
  JSON.stringify(z.toJSONSchema(assetSpecSchema), (key, value) => (unsupported.has(key) ? undefined : value)),
)

function buildUserParts(
  prompt: string,
  calibration: PromptCalibration,
  image?: ReferenceImage,
  refine?: RefineContext,
): NonNullable<Content['parts']> {
  if (!refine) {
    const request = { text: calibration.calibratedPrompt }
    return image ? [{ inlineData: image }, request] : [request]
  }
  const extra = prompt.trim()
  const direction = extra ? `\nExtra user direction: ${extra}` : ''
  const critique = `Inspect the attached 3-angle render (front, 3/4, side) of the current 3D asset and refine its JSON spec.
Fix awkward proportions, floating gaps, intersections, and stiff or blocky silhouettes into a charming Nintendo / Animal Crossing style using smooth "lathe", "tube", "capsule", and "sphere" primitives where appropriate while preserving the asset's identity and palette cohesion.${direction}

${calibration.calibratedPrompt}

Current JSON spec:
${JSON.stringify(refine.spec)}`
  return [...(image ? [{ inlineData: image }] : []), { inlineData: refine.snapshot }, { text: critique }]
}

function normalizeHex(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed
  const bare = trimmed.replace(/^(?:#|0x)/i, '')
  if (/^[0-9a-f]{3}$/i.test(bare)) return `#${bare.replace(/./g, (c) => c + c)}`
  if (/^[0-9a-f]{6}$/i.test(bare)) return `#${bare}`
  if (/^[0-9a-f]{8}$/i.test(bare)) return `#${bare.slice(0, 6)}`
  const rgb = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i)
  if (!rgb) return value
  return `#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`
}

function normalizeSpec(json: unknown): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json
  const record = json as Record<string, unknown>
  if (!Array.isArray(record.palette)) return json
  return { ...record, palette: record.palette.map(normalizeHex) }
}

/** Asks Gemini for an asset spec, retrying once with the validation issues. */
export async function generateSpec(
  ai: Pick<GoogleGenAI, 'models'>,
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  refine?: RefineContext,
): Promise<AssetSpec> {
  const resolvedCalibration = calibration ?? buildPromptCalibration(prompt, settings, !!image)
  const contents: Content[] = [{ role: 'user', parts: buildUserParts(prompt, resolvedCalibration, image, refine) }]
  let problem = ''

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemPrompt(settings.assetType),
        responseMimeType: 'application/json',
        responseJsonSchema,
        seed: settings.seed + attempt,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      },
    })
    const text = response.text ?? ''

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      problem = 'The response was not valid JSON.'
    }
    if (json !== undefined) {
      const result = assetSpecSchema.safeParse(normalizeSpec(json))
      if (result.success) {
        if (result.data.assetType === settings.assetType) return result.data
        problem = `assetType: Expected "${settings.assetType}", received "${result.data.assetType}"`
      } else {
        problem = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
      }
    }

    const hint = problem.includes('palette') ? '\nUse 6-digit #rrggbb hex strings like "#c86d51" for every palette color.' : ''
    contents.push(
      { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `The spec is invalid. Fix these issues and answer with the full corrected JSON spec:\n${problem}${hint}` }] },
    )
  }

  throw new Error(`Gemini returned an invalid spec after a retry:\n${problem}`)
}
