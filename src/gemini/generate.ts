import { ThinkingLevel, type Content, type GenerateContentResponse, type GoogleGenAI } from '@google/genai'
import { solveAssembly } from '../geometry/solveAssembly.ts'
import { assemblySpecSchema, normalizeAssemblySpec } from '../spec/assembly.ts'
import type { AiAttempt, GeneratedAsset, PromptCalibration, ReferenceImage, RefineContext, Settings } from '../spec/contracts.ts'
import { assetSpecSchema } from '../spec/schema.ts'
import { buildPromptCalibration } from './calibration.ts'
import { buildSystemPrompt } from './prompt.ts'

export const model = 'gemini-3.5-flash'

export const responseJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'assetType', 'palette', 'pivot', 'parts'],
  properties: {
    name: { type: 'string' },
    assetType: { type: 'string', enum: ['prop', 'character'] },
    palette: { type: 'array', minItems: 1, items: { type: 'string', description: '6-digit #rrggbb hex color, e.g. #c86d51' } },
    pivot: { type: 'string', enum: ['bottom-center', 'center'] },
    parts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'primitive', 'size', 'paletteIndex'],
        properties: {
          name: { type: 'string' },
          primitive: { type: 'string', enum: ['box', 'cylinder', 'capsule', 'sphere', 'torus', 'lathe', 'tube'] },
          size: { type: 'array', items: { type: 'number' } },
          paletteIndex: { type: 'integer' },
          axis: { type: 'string', enum: ['x', 'y', 'z'] },
          segments: { type: 'integer' },
          taper: { type: 'number' },
          tube: { type: 'number' },
          profile: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          path: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          radius: { type: 'number' },
          tilt: { type: 'array', items: { type: 'number' } },
          mirror: { type: 'boolean' },
          attach: {
            type: 'object',
            additionalProperties: false,
            required: ['parent', 'side'],
            properties: {
              parent: { type: 'string' },
              side: { type: 'string', enum: ['top', 'bottom', 'front', 'back', 'left', 'right', 'center'] },
              at: { type: 'array', items: { type: 'number' } },
              embed: { type: 'number' },
              align: { type: 'string', enum: ['surface', 'world'] },
            },
          },
        },
      },
    },
  },
}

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
  const currentSpecBlock = refine.assembly
    ? `Edit the current parent-link AssemblySpec directly so attached parts stay snapped together.\n\nCurrent AssemblySpec JSON:\n${JSON.stringify(refine.assembly)}`
    : `Convert and refine the current AssetSpec into a parent-link AssemblySpec while preserving its current layout, part placements, and proportions.\n\nCurrent AssetSpec JSON:\n${JSON.stringify(refine.spec)}`
  const critique = `Inspect the attached 3-angle render (front, 3/4, side) of the current 3D asset and refine it as an AssemblySpec JSON.
Fix awkward proportions, floating gaps, intersections, and stiff or blocky silhouettes into a charming Nintendo / Animal Crossing style using smooth "lathe", "tube", "capsule", and "sphere" primitives where appropriate while preserving the asset's identity and palette cohesion.${direction}

${calibration.calibratedPrompt}

${currentSpecBlock}`
  return [...(image ? [{ inlineData: image }] : []), { inlineData: refine.snapshot }, { text: critique }]
}

function parseJsonText(text: string): unknown {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  for (const candidate of [
    trimmed,
    trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1],
    (() => {
      const start = trimmed.indexOf('{')
      const end = trimmed.lastIndexOf('}')
      return start >= 0 && end > start ? trimmed.slice(start, end + 1) : undefined
    })(),
  ]) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate)
    } catch {}
  }
  return undefined
}

export class SpecGenerationError extends Error {
  attempts: AiAttempt[]

  constructor(message: string, attempts: AiAttempt[]) {
    super(message)
    this.name = 'SpecGenerationError'
    this.attempts = attempts
  }
}

function extractReasoning(response: GenerateContentResponse): string | undefined {
  const parts = response.candidates?.[0]?.content?.parts
  if (!parts) return undefined
  const thoughts = parts
    .filter((p): p is { thought: boolean; text: string } => Boolean(p.thought) && typeof p.text === 'string' && p.text.length > 0)
    .map((p) => p.text)
  return thoughts.length > 0 ? thoughts.join('\n') : undefined
}

export async function generateSpec(
  ai: Pick<GoogleGenAI, 'models'>,
  prompt: string,
  settings: Settings,
  image?: ReferenceImage,
  calibration?: PromptCalibration,
  refine?: RefineContext,
  signal?: AbortSignal,
): Promise<GeneratedAsset> {
  const resolvedCalibration = calibration ?? buildPromptCalibration(prompt, settings, !!image)
  const initialUser: Content = { role: 'user', parts: buildUserParts(prompt, resolvedCalibration, image, refine) }
  let contents: Content[] = [initialUser]
  let problem = ''
  let jsonFailed = false
  const attempts: AiAttempt[] = []

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemPrompt(),
        responseMimeType: 'application/json',
        responseJsonSchema,
        maxOutputTokens: 16384,
        seed: settings.seed + attempt,
        thinkingConfig: { thinkingLevel: jsonFailed ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM },
        ...(signal ? { abortSignal: signal } : {}),
      },
    })
    const text = response.text ?? ''
    const finishReason = response.candidates?.[0]?.finishReason
    const reasoning = extractReasoning(response)
    const entry: AiAttempt = {
      attempt: attempt + 1,
      text,
      ...(reasoning ? { reasoning } : {}),
      ...(finishReason ? { finishReason } : {}),
    }
    attempts.push(entry)
    const json = parseJsonText(text)

    if (json === undefined) {
      problem = !text.trim()
        ? finishReason
          ? `Empty response (${finishReason}).`
          : 'Empty response from model.'
        : finishReason === 'MAX_TOKENS'
          ? 'The response was truncated (MAX_TOKENS) and not valid JSON.'
          : 'The response was not valid JSON.'
      entry.problem = problem
      jsonFailed = true
      contents = [
        initialUser,
        { role: 'user', parts: [{ text: `Previous attempt failed (${problem}) Answer with one complete, compact JSON spec only. Omit unused optional part fields.` }] },
      ]
      continue
    }

    jsonFailed = false
    const result = assemblySpecSchema.safeParse(normalizeAssemblySpec(json))
    if (!result.success) {
      problem = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
    } else {
      try {
        const solved = solveAssembly(result.data)
        const solvedResult = assetSpecSchema.safeParse(solved)
        if (solvedResult.success) {
          return { spec: solvedResult.data, assembly: result.data, attempts }
        }
        problem = solvedResult.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
      } catch (e) {
        problem = e instanceof Error ? e.message : String(e)
      }
    }

    entry.problem = problem
    const hint = problem.includes('palette') ? '\nUse 6-digit #rrggbb hex strings like "#c86d51" for every palette color.' : ''
    contents.push(
      { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `The spec is invalid. Fix these issues and answer with the full corrected JSON spec:\n${problem}${hint}` }] },
    )
  }

  throw new SpecGenerationError(`Gemini returned an invalid spec after a retry:\n${problem}`, attempts)
}
