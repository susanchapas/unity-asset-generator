import { ThinkingLevel, type Content, type GoogleGenAI } from '@google/genai'
import type { PromptCalibration, ReferenceImage, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'
import { buildSystemPrompt } from './prompt.ts'

export const model = 'gemini-3.5-flash'

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim()
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return match ? match[1] : trimmed
}

/** Asks Gemini for an asset spec, retrying once with the validation issues. */
export async function generateSpec(
  ai: Pick<GoogleGenAI, 'models'>,
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  signal?: AbortSignal,
): Promise<AssetSpec> {
  const resolvedCalibration = calibration ?? buildPromptCalibration(prompt, settings, !!image)
  const request = { text: resolvedCalibration.calibratedPrompt }
  const contents: Content[] = [{ role: 'user', parts: image ? [{ inlineData: image }, request] : [request] }]
  let problem = ''

  for (let attempt = 0; attempt < 2; attempt++) {
    // Gemini 3.5 Flash's constrained decoding corrupts hex strings in `palette`,
    // so we use JSON mode + prompt contract + Zod validation instead of responseJsonSchema.
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemPrompt(settings.assetType),
        responseMimeType: 'application/json',
        seed: attempt === 0 ? settings.seed : (settings.seed + attempt) % 2_147_483_647,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        httpOptions: { timeout: 90_000 },
        ...(signal ? { abortSignal: signal } : {}),
      },
    })
    const text = response.text ?? ''

    let json: unknown
    try {
      json = JSON.parse(stripCodeFences(text))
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

    const modelContent = response.candidates?.[0]?.content
    contents.push(
      modelContent?.parts?.length ? { ...modelContent, role: 'model' } : { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `The spec is invalid. Fix these issues and answer with the full corrected JSON spec:\n${problem}` }] },
    )
  }

  throw new Error(`Gemini returned an invalid spec after a retry:\n${problem}`)
}
