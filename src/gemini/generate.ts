import { ThinkingLevel, type Content, type GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import type { PromptCalibration, ReferenceImage, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'
import { buildSystemPrompt } from './prompt.ts'

export const model = 'gemini-3.5-flash'

/** Gemini rejects schemas with many bounds, so Zod enforces them after the response instead. */
const unsupported = new Set(['$schema', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern'])

export const responseJsonSchema = JSON.parse(
  JSON.stringify(z.toJSONSchema(assetSpecSchema), (key, value) => (unsupported.has(key) ? undefined : value)),
)

/** Asks Gemini for an asset spec, retrying once with the validation issues. */
export async function generateSpec(
  ai: Pick<GoogleGenAI, 'models'>,
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
): Promise<AssetSpec> {
  const resolvedCalibration = calibration ?? buildPromptCalibration(prompt, settings, !!image)
  const request = { text: resolvedCalibration.calibratedPrompt }
  const contents: Content[] = [{ role: 'user', parts: image ? [{ inlineData: image }, request] : [request] }]
  let problem = ''

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemPrompt(settings.assetType),
        responseMimeType: 'application/json',
        responseJsonSchema,
        seed: settings.seed,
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
      const result = assetSpecSchema.safeParse(json)
      if (result.success) {
        if (result.data.assetType === settings.assetType) return result.data
        problem = `assetType: Expected "${settings.assetType}", received "${result.data.assetType}"`
      } else {
        problem = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
      }
    }

    contents.push(
      { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `The spec is invalid. Fix these issues and answer with the full corrected JSON spec:\n${problem}` }] },
    )
  }

  throw new Error(`Gemini returned an invalid spec after a retry:\n${problem}`)
}
