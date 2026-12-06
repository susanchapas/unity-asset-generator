import { ThinkingLevel } from '@google/genai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../../api/generate.ts'
import { defaultSettings, generateRequestSchema, refineContextSchema } from '../spec/contracts.ts'
import { assetSpecSchema } from '../spec/schema.ts'
import knight from '../spec/samples/knight.json'
import mug from '../spec/samples/mug.json'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'
import { buildGenerateRequest, requestSpec } from './client.ts'
import { generateSpec, model, normalizeSpec, responseJsonSchema } from './generate.ts'
import { buildSystemPrompt, buildUserPrompt } from './prompt.ts'

const mockAi = (...responses: (string | { text?: string; candidates?: { finishReason?: string }[] })[]) => {
  const generateContent = vi.fn()
  responses.forEach((res) => generateContent.mockResolvedValueOnce(typeof res === 'string' ? { text: res } : res))
  return { models: { generateContent } } as never as Parameters<typeof generateSpec>[0] & {
    models: { generateContent: typeof generateContent }
  }
}

const invalid = JSON.stringify({ ...mug, palette: [] })

describe('prompts', () => {
  it('exposes a flat JSON schema without oneOf and with minItems', () => {
    expect(responseJsonSchema.type).toBe('object')
    expect(responseJsonSchema).not.toHaveProperty('$schema')
    expect(JSON.stringify(responseJsonSchema)).not.toContain('oneOf')
    expect(responseJsonSchema.properties.palette.minItems).toBe(1)
    expect(responseJsonSchema.properties.parts.minItems).toBe(1)
  })

  it('includes slider values in the user prompt', () => {
    const text = buildUserPrompt('barrel', { ...defaultSettings, roundness: 0.9, detail: 0.1, paletteStyle: 'pastel', platform: 'mobile' })
    expect(text).toContain('barrel')
    expect(text).toContain('roundness 0.90')
    expect(text).toContain('detail 0.10')
    expect(text).toContain('pastel')
    expect(text).toContain('mobile')
  })

  it('includes few-shot examples in the system prompt', () => {
    expect(buildSystemPrompt()).toContain('Wooden Crate')
  })

  it('builds character system and user prompts with character rules and budget', () => {
    const sys = buildSystemPrompt('character')
    expect(sys).toContain('A-pose')
    expect(sys).toContain('+Z')
    expect(sys).toContain('64')
    expect(sys).toContain('capsule')
    expect(sys).toContain('LeftUpperArm')
    expect(sys).toContain('Golden Puppy')
    expect(sys).toContain('Low-Poly Knight')
    expect(sys).toContain('Scout Robot')

    const user = buildUserPrompt('goblin warrior', { ...defaultSettings, assetType: 'character', platform: 'desktop' })
    expect(user).toContain('character')
    expect(user).toContain('4,000')
    expect(user).toContain('quadrupeds')
  })

  it('calibrates reference-image depth and rounded capsule guidance', () => {
    const imageCal = buildPromptCalibration(
      'cute golden puppy',
      { ...defaultSettings, assetType: 'character', roundness: 0.9, detail: 0.85, materialMode: 'vertexColor' },
      true,
    )
    expect(imageCal.calibratedPrompt).toContain('reference image')
    expect(imageCal.calibratedPrompt).toContain('3D depth along Z')
    expect(imageCal.calibratedPrompt).toContain('capsules')
    expect(imageCal.calibratedPrompt).toContain('sample a cohesive, faithful color palette')
  })

  it('calibrates surface jitter, material mode, seed, and empty-prompt preview', () => {
    const crisp = buildPromptCalibration('', { ...defaultSettings, jitter: 0.05, materialMode: 'texture', seed: 7 })
    expect(crisp.tags.surface).toBe('crisp')
    expect(crisp.tags.material).toBe('palette tex')
    expect(crisp.calibratedPrompt).toContain('[describe a prop]')
    expect(crisp.calibratedPrompt).toContain('surfaceJitter 0.05')
    expect(crisp.calibratedPrompt).toContain('materialMode texture')
    expect(crisp.calibratedPrompt).toContain('seed: 7')

    const stylized = buildPromptCalibration('lantern', { ...defaultSettings, jitter: 0.25 })
    expect(stylized.tags.surface).toBe('stylized')

    const organic = buildPromptCalibration('boulder', { ...defaultSettings, jitter: 0.8, materialMode: 'vertexColor', seed: 42 })
    expect(organic.tags.surface).toBe('organic')
    expect(organic.tags.material).toBe('vertex color')
    expect(organic.calibratedPrompt).toContain('materialMode vertexColor')
    expect(organic.calibratedPrompt).toContain('seed: 42')
  })

  it('formats a compact calibration summary receipt', () => {
    const settings = { ...defaultSettings, detail: 0.8, roundness: 0.9, jitter: 0.7, paletteStyle: 'warm' as const, seed: 99 }
    const calibration = buildPromptCalibration('campfire', settings)
    const summary = formatCalibrationSummary(calibration, settings)
    expect(summary).toContain('prop')
    expect(summary).toContain('desktop (2,000 tris)')
    expect(summary).toContain('detail 80')
    expect(summary).toContain('rounded')
    expect(summary).toContain('organic')
    expect(summary).toContain('warm')
    expect(summary).toContain('palette tex')
    expect(summary).toContain('seed 99')
  })
})

describe('client request calibration', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds calibration into the generate request payload', async () => {
    const settings = { ...defaultSettings, roundness: 0.8, jitter: 0.6, seed: 123 }
    const expected = buildGenerateRequest('wooden shield', settings)
    expect(expected.calibration).toEqual(buildPromptCalibration('wooden shield', settings))

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(mug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('  wooden shield  ', settings)).resolves.toEqual(mug)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/generate')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual(expected)
  })

  it('forwards an AbortSignal to fetch when provided', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(mug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('ceramic mug', defaultSettings, undefined, undefined, controller.signal)).resolves.toEqual(mug)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [, init] = fetchMock.mock.calls[0]
    expect(init.signal).toBe(controller.signal)
  })

  it('includes refine context in buildGenerateRequest and requestSpec', async () => {
    const parsedMug = assetSpecSchema.parse(mug)
    const refine = { spec: parsedMug, snapshot: { mimeType: 'image/png' as const, data: 'AAAA' } }
    const expected = buildGenerateRequest('  round the handle  ', defaultSettings, undefined, undefined, refine)
    expect(expected.refine).toEqual(refine)
    expect(expected.prompt).toBe('round the handle')

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(mug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('  round the handle  ', defaultSettings, undefined, undefined, undefined, refine)).resolves.toEqual(mug)
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual(expected)
  })
})

describe('generateSpec', () => {
  it('returns a valid spec', async () => {
    const ai = mockAi(JSON.stringify(mug))
    await expect(generateSpec(ai, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(ai.models.generateContent).toHaveBeenCalledOnce()
  })

  it('sends the reference image before the prompt', async () => {
    const ai = mockAi(JSON.stringify(mug))
    const image = { mimeType: 'image/jpeg' as const, data: 'AAAA' }
    await generateSpec(ai, '', defaultSettings, image)
    const [{ parts }] = ai.models.generateContent.mock.calls[0][0].contents
    expect(parts[0]).toEqual({ inlineData: image })
    expect(parts[1].text).toContain('reference image')
  })

  it('retries once with the validation errors', async () => {
    const ai = mockAi(invalid, JSON.stringify(mug))
    await expect(generateSpec(ai, 'mug', defaultSettings)).resolves.toEqual(mug)
    const { contents } = ai.models.generateContent.mock.calls[1][0]
    expect(contents).toHaveLength(3)
    expect(contents[2].parts[0].text).toContain('palette')
  })

  it('throws after two invalid responses', async () => {
    const ai = mockAi(invalid, 'not json')
    await expect(generateSpec(ai, 'mug', defaultSettings)).rejects.toThrow(/invalid spec/)
    expect(ai.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('passes character system prompt and retries on assetType mismatch', async () => {
    const ai = mockAi(JSON.stringify(mug), JSON.stringify(knight))
    const charSettings = { ...defaultSettings, assetType: 'character' as const }
    await expect(generateSpec(ai, 'knight', charSettings)).resolves.toEqual(knight)
    expect(ai.models.generateContent).toHaveBeenCalledTimes(2)
    expect(ai.models.generateContent.mock.calls[0][0].config.systemInstruction).toContain('Low-Poly Knight')
    expect(ai.models.generateContent.mock.calls[1][0].contents[2].parts[0].text).toContain('assetType')
  })

  it('forwards settings.seed, thinkingConfig, and prebuilt calibration to Gemini', async () => {
    const ai = mockAi(JSON.stringify(mug))
    const settings = { ...defaultSettings, seed: 777 }
    const calibration = buildPromptCalibration('ceramic mug', settings)
    await expect(generateSpec(ai, 'ceramic mug', settings, undefined, calibration)).resolves.toEqual(mug)
    const call = ai.models.generateContent.mock.calls[0][0]
    expect(model).toBe('gemini-3.5-flash')
    expect(call.model).toBe('gemini-3.5-flash')
    expect(call.config.seed).toBe(777)
    expect(call.config.maxOutputTokens).toBe(16384)
    expect(call.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.MEDIUM })
    expect(call.contents[0].parts[0].text).toBe(calibration.calibratedPrompt)
  })

  it('extracts JSON wrapped in code fences or surrounding prose without retrying', async () => {
    const aiFenced = mockAi(`\`\`\`json\n${JSON.stringify(mug)}\n\`\`\``)
    await expect(generateSpec(aiFenced, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(aiFenced.models.generateContent).toHaveBeenCalledOnce()

    const aiProse = mockAi(`Here is the spec:\n${JSON.stringify(mug)}\nDone.`)
    await expect(generateSpec(aiProse, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(aiProse.models.generateContent).toHaveBeenCalledOnce()
  })

  it('retries cleanly with LOW thinking on truncated MAX_TOKENS JSON and surfaces diagnostics on double failure', async () => {
    const truncated = { text: '{"name":"Broken', candidates: [{ finishReason: 'MAX_TOKENS' }] }
    const aiRetry = mockAi(truncated, JSON.stringify(mug))
    await expect(generateSpec(aiRetry, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(aiRetry.models.generateContent).toHaveBeenCalledTimes(2)
    const retryCall = aiRetry.models.generateContent.mock.calls[1][0]
    expect(retryCall.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.LOW })
    expect(retryCall.contents).toHaveLength(2)
    expect(retryCall.contents.every((c: { role: string }) => c.role === 'user')).toBe(true)
    expect(retryCall.contents[1].parts[0].text).toContain('MAX_TOKENS')

    const aiTruncatedTwice = mockAi(truncated, truncated)
    await expect(generateSpec(aiTruncatedTwice, 'mug', defaultSettings)).rejects.toThrow(/MAX_TOKENS/)

    const aiEmptyTwice = mockAi({ text: '' }, { text: '   ' })
    await expect(generateSpec(aiEmptyTwice, 'mug', defaultSettings)).rejects.toThrow(/Empty response/)
  })

  it('builds refine prompt parts with optional reference image and extra direction', async () => {
    const parsedMug = assetSpecSchema.parse(mug)
    const snapshot = { mimeType: 'image/png' as const, data: 'AAAA' }
    const image = { mimeType: 'image/jpeg' as const, data: 'BBBB' }
    const calibration = buildPromptCalibration('make handle thicker', defaultSettings, true)

    const aiWithImage = mockAi(JSON.stringify(mug))
    await generateSpec(aiWithImage, '  make handle thicker  ', defaultSettings, image, calibration, { spec: parsedMug, snapshot })
    const partsWithImage = aiWithImage.models.generateContent.mock.calls[0][0].contents[0].parts
    expect(partsWithImage).toHaveLength(3)
    expect(partsWithImage[0]).toEqual({ inlineData: image })
    expect(partsWithImage[1]).toEqual({ inlineData: snapshot })
    expect(partsWithImage[2].text).toContain('Inspect the attached 3-angle render')
    expect(partsWithImage[2].text).toContain('Extra user direction: make handle thicker')
    expect(partsWithImage[2].text).toContain(calibration.calibratedPrompt)
    expect(partsWithImage[2].text).toContain(JSON.stringify(parsedMug))

    const aiNoImage = mockAi(JSON.stringify(mug))
    await generateSpec(aiNoImage, '   ', defaultSettings, undefined, undefined, { spec: parsedMug, snapshot })
    const partsNoImage = aiNoImage.models.generateContent.mock.calls[0][0].contents[0].parts
    expect(partsNoImage).toHaveLength(2)
    expect(partsNoImage[0]).toEqual({ inlineData: snapshot })
    expect(partsNoImage[1].text).not.toContain('Extra user direction:')
  })

  it('normalizes palette colors before validation and increments seed on retry', async () => {
    const coerced = {
      ...mug,
      palette: ['#abc', '0x112233'],
      parts: mug.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiCoerced = mockAi(JSON.stringify(coerced))
    const res1 = await generateSpec(aiCoerced, 'mug', defaultSettings)
    expect(res1.palette).toEqual(['#aabbcc', '#112233'])

    const moreCoerced = {
      ...mug,
      palette: ['445566', '#778899aa'],
      parts: mug.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiMore = mockAi(JSON.stringify(moreCoerced))
    const res2 = await generateSpec(aiMore, 'mug', defaultSettings)
    expect(res2.palette).toEqual(['#445566', '#778899'])

    const rgbCoerced = {
      ...mug,
      palette: ['rgb(10, 20, 30)', 'rgba(300, 128, 0, 0.5)'],
      parts: mug.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiRgb = mockAi(invalid, JSON.stringify(rgbCoerced))
    const settings = { ...defaultSettings, seed: 50 }
    const res3 = await generateSpec(aiRgb, 'mug', settings)
    expect(res3.palette).toEqual(['#0a141e', '#ff8000'])
    expect(aiRgb.models.generateContent.mock.calls[0][0].config.seed).toBe(50)
    expect(aiRgb.models.generateContent.mock.calls[1][0].config.seed).toBe(51)
  })

  it('strips irrelevant flat-schema fields and fills primitive defaults', () => {
    const basePart = { size: [1, 1, 1], position: [0, 0, 0], rotation: [0, 0, 0], paletteIndex: 0 }
    const raw = {
      name: 'Mixed',
      assetType: 'prop',
      palette: ['red', 'Cream', '#c86d51 (oak)', '#abc (mint)'],
      pivot: 'bottom-center',
      parts: [
        { ...basePart, name: 'Box', primitive: 'box', segments: 12, taper: 0.5, tube: 0.2 },
        { ...basePart, name: 'Ball', primitive: 'sphere', taper: 1, radius: 0.3 },
        { ...basePart, name: 'Cyl', primitive: 'cylinder' },
        { ...basePart, name: 'Cap', primitive: 'capsule' },
        { ...basePart, name: 'Ring', primitive: 'torus' },
        { ...basePart, name: 'Pot', primitive: 'lathe', profile: [[0.4, 0], [0.5, 1]] },
        { ...basePart, name: 'Tail', primitive: 'tube', path: [[0, 0, 0], [0, 0.5, 0]] },
      ],
    }

    const normalized = normalizeSpec(raw) as { palette: string[]; parts: Record<string, unknown>[] }
    expect(normalized.palette).toEqual(['#ff0000', '#fffdd0', '#c86d51', '#aabbcc'])
    expect(normalized.parts[0]).not.toHaveProperty('segments')
    expect(normalized.parts[0]).not.toHaveProperty('taper')
    expect(normalized.parts[0]).not.toHaveProperty('tube')
    expect(normalized.parts[1]).not.toHaveProperty('taper')
    expect(normalized.parts[1]).not.toHaveProperty('radius')
    expect(normalized.parts[1].segments).toBe(12)
    expect(normalized.parts[2]).toMatchObject({ segments: 12, taper: 1 })
    expect(normalized.parts[3]).toMatchObject({ segments: 12 })
    expect(normalized.parts[4]).toMatchObject({ segments: 12, tube: 0.25 })
    expect(normalized.parts[5]).toMatchObject({ segments: 12, profile: [[0.4, 0], [0.5, 1]] })
    expect(normalized.parts[6]).toMatchObject({ segments: 12, radius: 0.1, taper: 1 })
    expect(assetSpecSchema.safeParse(normalized).success).toBe(true)
  })

  it('rejects genuinely invalid specs after normalization', () => {
    const basePart = { name: 'P', size: [1, 1, 1], position: [0, 0, 0], rotation: [0, 0, 0], paletteIndex: 0 }
    expect(assetSpecSchema.safeParse(normalizeSpec({ ...mug, parts: [] })).success).toBe(false)
    expect(assetSpecSchema.safeParse(normalizeSpec({ ...mug, palette: ['chartreuse-ish'] })).success).toBe(false)
    expect(assetSpecSchema.safeParse(normalizeSpec({ ...mug, parts: [{ ...basePart, primitive: 'lathe' }] })).success).toBe(false)
    expect(assetSpecSchema.safeParse(normalizeSpec({ ...mug, parts: [{ ...basePart, primitive: 'tube' }] })).success).toBe(false)
    expect(assetSpecSchema.safeParse(normalizeSpec({ ...mug, parts: [{ ...basePart, primitive: 'box', paletteIndex: 99 }] })).success).toBe(false)
  })
})

describe('api handler', () => {
  afterEach(() => vi.unstubAllEnvs())

  const post = (body: unknown) =>
    handler.fetch(new Request('http://x/api/generate', { method: 'POST', body: JSON.stringify(body) }))

  it('returns 400 for a bad body', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'key')
    const res = await post({ prompt: '', settings: defaultSettings })
    expect(res.status).toBe(400)
    expect(await res.json()).toHaveProperty('error')
  })

  it('returns 500 when the key is missing', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    const res = await post({ prompt: 'barrel', settings: defaultSettings })
    expect(res.status).toBe(500)
  })

  it('accepts character settings past request validation', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    const res = await post({ prompt: 'knight', settings: { ...defaultSettings, assetType: 'character' } })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'GEMINI_API_KEY is not configured' })
  })

  it('accepts matching calibration and rejects mismatched calibration', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    const req = buildGenerateRequest('knight', { ...defaultSettings, assetType: 'character', seed: 19 })
    const validRes = await post(req)
    expect(validRes.status).toBe(500)
    expect(await validRes.json()).toEqual({ error: 'GEMINI_API_KEY is not configured' })

    vi.stubEnv('GEMINI_API_KEY', 'key')
    const mismatchedRes = await post({
      ...req,
      calibration: { ...req.calibration!, seed: 20 },
    })
    expect(mismatchedRes.status).toBe(400)
    expect(await mismatchedRes.json()).toHaveProperty('error')
  })

  it('validates refine requests with empty prompt and rejects invalid refine context', async () => {
    const parsedMug = assetSpecSchema.parse(mug)
    const refine = { spec: parsedMug, snapshot: { mimeType: 'image/png' as const, data: 'AAAA' } }
    expect(refineContextSchema.safeParse(refine).success).toBe(true)
    expect(generateRequestSchema.safeParse({ prompt: '', settings: defaultSettings, refine }).success).toBe(true)

    vi.stubEnv('GEMINI_API_KEY', 'key')
    const badRes = await post({
      prompt: '',
      settings: defaultSettings,
      refine: { spec: parsedMug, snapshot: { mimeType: 'image/gif', data: 'AAAA' } },
    })
    expect(badRes.status).toBe(400)
    expect(await badRes.json()).toHaveProperty('error')
  })
})
