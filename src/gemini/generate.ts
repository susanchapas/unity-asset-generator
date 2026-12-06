import { ThinkingLevel, type Content, type GoogleGenAI } from '@google/genai'
import type { PromptCalibration, ReferenceImage, RefineContext, Settings } from '../spec/contracts.ts'
import { assetSpecSchema, type AssetSpec } from '../spec/schema.ts'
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
    palette: { type: 'array', minItems: 1, items: { type: 'string' } },
    pivot: { type: 'string', enum: ['bottom-center', 'center'] },
    parts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'primitive', 'size', 'position', 'rotation', 'paletteIndex'],
        properties: {
          name: { type: 'string' },
          primitive: { type: 'string', enum: ['box', 'cylinder', 'capsule', 'sphere', 'torus', 'lathe', 'tube'] },
          size: { type: 'array', items: { type: 'number' } },
          position: { type: 'array', items: { type: 'number' } },
          rotation: { type: 'array', items: { type: 'number' } },
          paletteIndex: { type: 'integer' },
          segments: { type: 'integer' },
          taper: { type: 'number' },
          tube: { type: 'number' },
          profile: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          path: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          radius: { type: 'number' },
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
  const critique = `Inspect the attached 3-angle render (front, 3/4, side) of the current 3D asset and refine its JSON spec.
Fix awkward proportions, floating gaps, intersections, and stiff or blocky silhouettes into a charming Nintendo / Animal Crossing style using smooth "lathe", "tube", "capsule", and "sphere" primitives where appropriate while preserving the asset's identity and palette cohesion.${direction}

${calibration.calibratedPrompt}

Current JSON spec:
${JSON.stringify(refine.spec)}`
  return [...(image ? [{ inlineData: image }] : []), { inlineData: refine.snapshot }, { text: critique }]
}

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

function normalizeHex(value: unknown): unknown {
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

const partOptionalFields: Record<string, Record<string, unknown>> = {
  box: {},
  cylinder: { segments: 12, taper: 1 },
  capsule: { segments: 12 },
  sphere: { segments: 12 },
  torus: { segments: 12, tube: 0.25 },
  lathe: { segments: 12, profile: undefined },
  tube: { segments: 12, path: undefined, radius: 0.1, taper: 1 },
}

function normalizePart(part: unknown): unknown {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return part
  const record = part as Record<string, unknown>
  const fields = typeof record.primitive === 'string' ? partOptionalFields[record.primitive] : undefined
  if (!fields) return part
  const normalized: Record<string, unknown> = {
    name: record.name,
    primitive: record.primitive,
    size: record.size,
    position: record.position,
    rotation: record.rotation,
    paletteIndex: record.paletteIndex,
  }
  for (const [key, fallback] of Object.entries(fields)) {
    const val = record[key] ?? fallback
    if (val !== undefined) normalized[key] = val
  }
  return normalized
}

export function normalizeSpec(json: unknown): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json
  const record = json as Record<string, unknown>
  return {
    ...record,
    ...(Array.isArray(record.palette) ? { palette: record.palette.map(normalizeHex) } : {}),
    ...(Array.isArray(record.parts) ? { parts: record.parts.map(normalizePart) } : {}),
  }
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
  const initialUser: Content = { role: 'user', parts: buildUserParts(prompt, resolvedCalibration, image, refine) }
  let contents: Content[] = [initialUser]
  let problem = ''
  let jsonFailed = false

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemPrompt(settings.assetType),
        responseMimeType: 'application/json',
        responseJsonSchema,
        maxOutputTokens: 16384,
        seed: settings.seed + attempt,
        thinkingConfig: { thinkingLevel: jsonFailed ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM },
      },
    })
    const text = response.text ?? ''
    const json = parseJsonText(text)

    if (json === undefined) {
      const finishReason = response.candidates?.[0]?.finishReason
      problem = !text.trim()
        ? finishReason
          ? `Empty response (${finishReason}).`
          : 'Empty response from model.'
        : finishReason === 'MAX_TOKENS'
          ? 'The response was truncated (MAX_TOKENS) and not valid JSON.'
          : 'The response was not valid JSON.'
      jsonFailed = true
      contents = [
        initialUser,
        { role: 'user', parts: [{ text: `Previous attempt failed (${problem}) Answer with one complete, compact JSON spec only. Omit unused optional part fields.` }] },
      ]
      continue
    }

    jsonFailed = false
    const result = assetSpecSchema.safeParse(normalizeSpec(json))
    if (result.success) {
      if (result.data.assetType === settings.assetType) return result.data
      problem = `assetType: Expected "${settings.assetType}", received "${result.data.assetType}"`
    } else {
      problem = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
    }

    const hint = problem.includes('palette') ? '\nUse 6-digit #rrggbb hex strings like "#c86d51" for every palette color.' : ''
    contents.push(
      { role: 'model', parts: [{ text }] },
      { role: 'user', parts: [{ text: `The spec is invalid. Fix these issues and answer with the full corrected JSON spec:\n${problem}${hint}` }] },
    )
  }

  throw new Error(`Gemini returned an invalid spec after a retry:\n${problem}`)
}
