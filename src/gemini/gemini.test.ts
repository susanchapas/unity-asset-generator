import { ApiError, ThinkingLevel } from '@google/genai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler, { aiHttpOptions, formatApiError } from '../../api/generate.ts'
import { solveAssembly } from '../geometry/solveAssembly.ts'
import { assemblySpecSchema, normalizeAssemblySpec, type AssemblySpec } from '../spec/assembly.ts'
import { defaultSettings, generatedAssetSchema, generateRequestSchema, refineContextSchema } from '../spec/contracts.ts'
import { assetSpecSchema } from '../spec/schema.ts'
import mug from '../spec/samples/mug.json'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'
import { buildGenerateRequest, requestSpec, RequestSpecError } from './client.ts'
import { generateSpec, model, responseJsonSchema, SpecGenerationError } from './generate.ts'
import { buildOpenAIMessages, completionsUrl, createLocalAi, defaultLocalModel, maxLocalThinkingTokens, maxLocalTokens } from './local.ts'
import { buildSystemPrompt, buildUserPrompt } from './prompt.ts'

const mockAi = (...responses: (string | { text?: string; candidates?: { finishReason?: string }[] })[]) => {
  const generateContent = vi.fn()
  responses.forEach((res) => generateContent.mockResolvedValueOnce(typeof res === 'string' ? { text: res } : res))
  return { models: { generateContent } } as never as Parameters<typeof generateSpec>[0] & {
    models: { generateContent: typeof generateContent }
  }
}

const mugAssembly: AssemblySpec = {
  name: 'Ceramic Mug',
  assetType: 'prop',
  palette: ['#d97757', '#f3e9dc'],
  pivot: 'bottom-center',
  parts: [
    {
      name: 'Body',
      primitive: 'lathe',
      axis: 'y',
      size: [0.1, 0.11, 0.1],
      profile: [[0.42, 0], [0.46, 0.5], [0.48, 1]],
      paletteIndex: 0,
      segments: 14,
    },
    {
      name: 'Handle',
      primitive: 'tube',
      size: [0.05, 0.07, 0.02],
      path: [[0, 0.4, 0], [0.6, 0, 0], [0, -0.4, 0]],
      radius: 0.16,
      taper: 1,
      paletteIndex: 0,
      segments: 12,
      attach: { parent: 'Body', side: 'left', at: [0, 0], embed: 0.25 },
    },
  ],
}

const knightAssembly: AssemblySpec = {
  name: 'Cozy Knight',
  assetType: 'character',
  palette: ['#7b8a99', '#505b68'],
  pivot: 'bottom-center',
  parts: [
    { name: 'Torso', primitive: 'capsule', axis: 'y', size: [0.42, 0.52, 0.28], paletteIndex: 0, segments: 14 },
    { name: 'Head', primitive: 'sphere', size: [0.34, 0.34, 0.34], paletteIndex: 0, segments: 16, attach: { parent: 'Torso', side: 'top', embed: 0.2 } },
    { name: 'Leg', primitive: 'capsule', axis: 'y', size: [0.15, 0.44, 0.15], paletteIndex: 1, segments: 12, mirror: true, attach: { parent: 'Torso', side: 'bottom', at: [0.42, 0], embed: 0.2 } },
  ],
}

const solvedMug = generatedAssetSchema.parse({ spec: solveAssembly(mugAssembly), assembly: mugAssembly })
const solvedKnight = generatedAssetSchema.parse({ spec: solveAssembly(knightAssembly), assembly: knightAssembly })
const invalid = JSON.stringify({ ...mugAssembly, palette: [] })

describe('prompts', () => {
  it('exposes a flat AssemblySpec JSON schema without oneOf and with minItems', () => {
    expect(responseJsonSchema.type).toBe('object')
    expect(responseJsonSchema).not.toHaveProperty('$schema')
    expect(JSON.stringify(responseJsonSchema)).not.toContain('oneOf')
    expect(responseJsonSchema.properties.palette.minItems).toBe(1)
    expect(responseJsonSchema.properties.parts.minItems).toBe(1)
    expect(responseJsonSchema.properties.parts.items.properties).toHaveProperty('attach')
    expect(responseJsonSchema.properties.parts.items.properties).toHaveProperty('mirror')
    expect(responseJsonSchema.properties.parts.items.properties).toHaveProperty('axis')
  })

  it('includes slider values in the user prompt', () => {
    const text = buildUserPrompt('barrel', { ...defaultSettings, roundness: 0.9, detail: 0.1, paletteStyle: 'pastel', platform: 'mobile' })
    expect(text).toContain('barrel')
    expect(text).toContain('roundness 0.90')
    expect(text).toContain('detail 0.10')
    expect(text).toContain('pastel')
    expect(text).toContain('mobile')
  })

  it('includes AssemblySpec rules and few-shot examples in the system prompt', () => {
    const sys = buildSystemPrompt()
    expect(sys).toContain('Wooden Crate')
    expect(sys).toContain('Floor Lamp')
    expect(sys).toContain('attach')
    expect(sys).toContain('mirror')
    expect(sys).toContain('32')
    expect(sys).toContain('AssemblySpec')
    expect(sys).toContain('+Z')
    expect(sys).toContain('64')
    expect(sys).toContain('Cozy Pup')
    expect(sys).toContain('Face Foot')
    expect(sys).toContain('Cozy Knight')
    expect(sys).toContain('on "top"/"bottom"')
    expect(sys).toContain('axis: "z" and depthZ > widthX/heightY')

    const user = buildUserPrompt('goblin warrior', { ...defaultSettings, platform: 'desktop' })
    expect(user).toContain('character')
    expect(user).toContain('2,000')
    expect(user).toContain('4,000')

    const canonicalOrder = Object.keys(responseJsonSchema.properties.parts.items.properties)
    const specs = [...sys.matchAll(/^Spec: (\{.*\})$/gm)].map((m) => JSON.parse(m[1]) as { parts: Record<string, unknown>[] })
    expect(specs.length).toBeGreaterThan(0)
    for (const spec of specs) {
      for (const part of spec.parts) {
        const keys = Object.keys(part)
        const indices = keys.map((k) => canonicalOrder.indexOf(k))
        expect(indices.every((idx, pos) => idx >= 0 && (pos === 0 || idx > indices[pos - 1]))).toBe(true)
      }
    }
  })

  it('calibrates reference-image depth and rounded capsule guidance', () => {
    const imageCal = buildPromptCalibration(
      'cute golden puppy',
      { ...defaultSettings, roundness: 0.9, detail: 0.85, materialMode: 'vertexColor' },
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
    expect(crisp.calibratedPrompt).toContain('[describe an asset]')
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
    expect(summary).toContain('desktop')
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

  it('builds calibration into the generate request payload and parses GeneratedAsset', async () => {
    const settings = { ...defaultSettings, roundness: 0.8, jitter: 0.6, seed: 123 }
    const expected = buildGenerateRequest('wooden shield', settings)
    expect(expected.calibration).toEqual(buildPromptCalibration('wooden shield', settings))

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(solvedMug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('  wooden shield  ', settings)).resolves.toEqual(solvedMug)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/generate')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual(expected)
  })

  it('forwards an AbortSignal to fetch when provided', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(solvedMug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('ceramic mug', defaultSettings, undefined, undefined, controller.signal)).resolves.toEqual(solvedMug)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [, init] = fetchMock.mock.calls[0]
    expect(init.signal).toBe(controller.signal)
  })

  it('includes refine context with optional assembly in buildGenerateRequest and requestSpec', async () => {
    const refine = { spec: solvedMug.spec, assembly: solvedMug.assembly, snapshot: { mimeType: 'image/png' as const, data: 'AAAA' } }
    const expected = buildGenerateRequest('  round the handle  ', defaultSettings, undefined, undefined, refine)
    expect(expected.refine).toEqual(refine)
    expect(expected.prompt).toBe('round the handle')

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(solvedMug), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestSpec('  round the handle  ', defaultSettings, undefined, undefined, undefined, refine)).resolves.toEqual(solvedMug)
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual(expected)
  })

  it('throws RequestSpecError with parsed attempts when error response includes attempts', async () => {
    const attempts = [{ attempt: 1, text: '{"name":"Broken', finishReason: 'MAX_TOKENS', problem: 'truncated' }]
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Invalid spec', attempts }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const err = await requestSpec('mug', defaultSettings).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RequestSpecError)
    expect((err as RequestSpecError).message).toBe('Invalid spec')
    expect((err as RequestSpecError).attempts).toEqual(attempts)
  })
})

describe('generateSpec', () => {
  it('solves and returns a valid GeneratedAsset', async () => {
    const raw = JSON.stringify(mugAssembly)
    const ai = mockAi(raw)
    const result = await generateSpec(ai, 'mug', defaultSettings)
    expect(result).toMatchObject(solvedMug)
    expect(result.attempts).toEqual([{ attempt: 1, text: raw }])
    expect(ai.models.generateContent).toHaveBeenCalledOnce()
  })

  it('sends the reference image before the prompt', async () => {
    const ai = mockAi(JSON.stringify(mugAssembly))
    const image = { mimeType: 'image/jpeg' as const, data: 'AAAA' }
    await generateSpec(ai, '', defaultSettings, image)
    const [{ parts }] = ai.models.generateContent.mock.calls[0][0].contents
    expect(parts[0]).toEqual({ inlineData: image })
    expect(parts[1].text).toContain('reference image')
  })

  it('retries once with validation errors and with solveAssembly errors', async () => {
    const ai = mockAi(invalid, JSON.stringify(mugAssembly))
    const retried = await generateSpec(ai, 'mug', defaultSettings)
    expect(retried).toMatchObject(solvedMug)
    expect(retried.attempts).toHaveLength(2)
    expect(retried.attempts?.[0].problem).toContain('palette')
    const { contents } = ai.models.generateContent.mock.calls[1][0]
    expect(contents).toHaveLength(3)
    expect(contents[2].parts[0].text).toContain('palette')

    const badParent: AssemblySpec = {
      ...mugAssembly,
      parts: [
        mugAssembly.parts[0],
        { ...mugAssembly.parts[1], attach: { parent: 'Ghost', side: 'left' } },
      ],
    }
    const aiSolveRetry = mockAi(JSON.stringify(badParent), JSON.stringify(mugAssembly))
    await expect(generateSpec(aiSolveRetry, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
    expect(aiSolveRetry.models.generateContent).toHaveBeenCalledTimes(2)
    expect(aiSolveRetry.models.generateContent.mock.calls[1][0].contents[2].parts[0].text).toContain('unknown parent')

    const unattached: AssemblySpec = {
      ...mugAssembly,
      parts: mugAssembly.parts.map(({ attach: _attach, ...rest }) => rest),
    }
    const aiMultiRoot = mockAi(JSON.stringify(unattached), JSON.stringify(mugAssembly))
    await expect(generateSpec(aiMultiRoot, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
    expect(aiMultiRoot.models.generateContent).toHaveBeenCalledTimes(2)
    expect(aiMultiRoot.models.generateContent.mock.calls[1][0].contents[2].parts[0].text).toContain('omit attach')
  })

  it('throws SpecGenerationError with attempts after two invalid responses', async () => {
    const ai = mockAi(invalid, 'not json')
    const err = await generateSpec(ai, 'mug', defaultSettings).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SpecGenerationError)
    expect((err as SpecGenerationError).message).toMatch(/invalid spec/)
    expect((err as SpecGenerationError).attempts).toHaveLength(2)
    expect((err as SpecGenerationError).attempts[0].text).toBe(invalid)
    expect((err as SpecGenerationError).attempts[1].text).toBe('not json')
    expect((err as SpecGenerationError).attempts[1].problem).toContain('not valid JSON')
    expect(ai.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('accepts both prop and character assetTypes automatically in one call', async () => {
    const aiProp = mockAi(JSON.stringify(mugAssembly))
    await expect(generateSpec(aiProp, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
    expect(aiProp.models.generateContent).toHaveBeenCalledOnce()

    const aiChar = mockAi(JSON.stringify(knightAssembly))
    await expect(generateSpec(aiChar, 'knight', defaultSettings)).resolves.toMatchObject(solvedKnight)
    expect(aiChar.models.generateContent).toHaveBeenCalledOnce()
    expect(aiChar.models.generateContent.mock.calls[0][0].config.systemInstruction).toContain('Cozy Knight')
  })

  it('forwards settings.seed, thinkingConfig, and prebuilt calibration to Gemini', async () => {
    const ai = mockAi(JSON.stringify(mugAssembly))
    const settings = { ...defaultSettings, seed: 777 }
    const calibration = buildPromptCalibration('ceramic mug', settings)
    await expect(generateSpec(ai, 'ceramic mug', settings, undefined, calibration)).resolves.toMatchObject(solvedMug)
    const call = ai.models.generateContent.mock.calls[0][0]
    expect(model).toBe('gemini-3.5-flash')
    expect(call.model).toBe('gemini-3.5-flash')
    expect(call.config.seed).toBe(777)
    expect(call.config.maxOutputTokens).toBe(16384)
    expect(call.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.MEDIUM })
    expect(call.contents[0].parts[0].text).toBe(calibration.calibratedPrompt)
  })

  it('extracts JSON wrapped in code fences or surrounding prose without retrying', async () => {
    const aiFenced = mockAi(`\`\`\`json\n${JSON.stringify(mugAssembly)}\n\`\`\``)
    await expect(generateSpec(aiFenced, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
    expect(aiFenced.models.generateContent).toHaveBeenCalledOnce()

    const aiProse = mockAi(`Here is the spec:\n${JSON.stringify(mugAssembly)}\nDone.`)
    await expect(generateSpec(aiProse, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
    expect(aiProse.models.generateContent).toHaveBeenCalledOnce()
  })

  it('retries cleanly with LOW thinking on truncated MAX_TOKENS JSON and surfaces diagnostics on double failure', async () => {
    const truncated = { text: '{"name":"Broken', candidates: [{ finishReason: 'MAX_TOKENS' }] }
    const aiRetry = mockAi(truncated, JSON.stringify(mugAssembly))
    await expect(generateSpec(aiRetry, 'mug', defaultSettings)).resolves.toMatchObject(solvedMug)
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

  it('builds refine prompt parts using assembly when provided and spec when omitted', async () => {
    const parsedMug = assetSpecSchema.parse(mug)
    const snapshot = { mimeType: 'image/png' as const, data: 'AAAA' }
    const image = { mimeType: 'image/jpeg' as const, data: 'BBBB' }
    const calibration = buildPromptCalibration('make handle thicker', defaultSettings, true)

    const aiWithAssembly = mockAi(JSON.stringify(mugAssembly))
    await generateSpec(aiWithAssembly, '  make handle thicker  ', defaultSettings, image, calibration, {
      spec: parsedMug,
      assembly: mugAssembly,
      snapshot,
    })
    const partsWithAssembly = aiWithAssembly.models.generateContent.mock.calls[0][0].contents[0].parts
    expect(partsWithAssembly).toHaveLength(3)
    expect(partsWithAssembly[0]).toEqual({ inlineData: image })
    expect(partsWithAssembly[1]).toEqual({ inlineData: snapshot })
    expect(partsWithAssembly[2].text).toContain('Inspect the attached 3-angle render')
    expect(partsWithAssembly[2].text).toContain('Extra user direction: make handle thicker')
    expect(partsWithAssembly[2].text).toContain('Current AssemblySpec JSON:')
    expect(partsWithAssembly[2].text).toContain(JSON.stringify(mugAssembly))

    const aiLegacySpec = mockAi(JSON.stringify(mugAssembly))
    await generateSpec(aiLegacySpec, '   ', defaultSettings, undefined, undefined, { spec: parsedMug, snapshot })
    const partsLegacy = aiLegacySpec.models.generateContent.mock.calls[0][0].contents[0].parts
    expect(partsLegacy).toHaveLength(2)
    expect(partsLegacy[0]).toEqual({ inlineData: snapshot })
    expect(partsLegacy[1].text).not.toContain('Extra user direction:')
    expect(partsLegacy[1].text).toContain('Current AssetSpec JSON:')
    expect(partsLegacy[1].text).toContain(JSON.stringify(parsedMug))
  })

  it('normalizes palette colors before validation and increments seed on retry', async () => {
    const coerced = {
      ...mugAssembly,
      palette: ['#abc', '0x112233'],
      parts: mugAssembly.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiCoerced = mockAi(JSON.stringify(coerced))
    const res1 = await generateSpec(aiCoerced, 'mug', defaultSettings)
    expect(res1.spec.palette).toEqual(['#aabbcc', '#112233'])

    const moreCoerced = {
      ...mugAssembly,
      palette: ['445566', '#778899aa'],
      parts: mugAssembly.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiMore = mockAi(JSON.stringify(moreCoerced))
    const res2 = await generateSpec(aiMore, 'mug', defaultSettings)
    expect(res2.spec.palette).toEqual(['#445566', '#778899'])

    const rgbCoerced = {
      ...mugAssembly,
      palette: ['rgb(10, 20, 30)', 'rgba(300, 128, 0, 0.5)'],
      parts: mugAssembly.parts.map((part) => ({ ...part, paletteIndex: 0 })),
    }
    const aiRgb = mockAi(invalid, JSON.stringify(rgbCoerced))
    const settings = { ...defaultSettings, seed: 50 }
    const res3 = await generateSpec(aiRgb, 'mug', settings)
    expect(res3.spec.palette).toEqual(['#0a141e', '#ff8000'])
    expect(aiRgb.models.generateContent.mock.calls[0][0].config.seed).toBe(50)
    expect(aiRgb.models.generateContent.mock.calls[1][0].config.seed).toBe(51)
  })

  it('strips irrelevant flat-schema fields, nulls, clamps attach, and fills primitive defaults', () => {
    const basePart = { size: [1, 1, 1], paletteIndex: 0 }
    const raw = {
      name: 'Mixed',
      assetType: 'prop',
      palette: ['red', 'Cream', '#c86d51 (oak)', '#abc (mint)'],
      pivot: 'bottom-center',
      parts: [
        { ...basePart, name: 'Box', primitive: 'box', segments: 12, taper: 0.5, tube: 0.2, axis: null, tilt: null, mirror: null, attach: null },
        { ...basePart, name: 'Ball', primitive: 'sphere', taper: 1, radius: 0.3, attach: { parent: 'Box', side: 'front', at: [2.5, -3], embed: 1.5, align: null } },
        { ...basePart, name: 'Cyl', primitive: 'cylinder', attach: { parent: 'Box', side: 'top', embed: -0.4 } },
        { ...basePart, name: 'Cap', primitive: 'capsule' },
        { ...basePart, name: 'Ring', primitive: 'torus' },
        { ...basePart, name: 'Pot', primitive: 'lathe', profile: [[0.4, 0], [0.5, 1]] },
        { ...basePart, name: 'Tail', primitive: 'tube', path: [[0, 0, 0], [0, 0.5, 0]] },
      ],
    }

    const normalized = normalizeAssemblySpec(raw) as { palette: string[]; parts: Record<string, unknown>[] }
    expect(normalized.palette).toEqual(['#ff0000', '#fffdd0', '#c86d51', '#aabbcc'])
    expect(normalized.parts[0]).not.toHaveProperty('segments')
    expect(normalized.parts[0]).not.toHaveProperty('taper')
    expect(normalized.parts[0]).not.toHaveProperty('tube')
    expect(normalized.parts[0]).not.toHaveProperty('attach')
    expect(normalized.parts[0]).not.toHaveProperty('axis')
    expect(normalized.parts[1]).not.toHaveProperty('taper')
    expect(normalized.parts[1]).not.toHaveProperty('radius')
    expect(normalized.parts[1].segments).toBe(12)
    expect(normalized.parts[1].attach).toEqual({ parent: 'Box', side: 'front', at: [1, -1], embed: 1 })
    expect(normalized.parts[2]).toMatchObject({ segments: 12, taper: 1, attach: { parent: 'Box', side: 'top', embed: 0 } })
    expect(normalized.parts[3]).toMatchObject({ segments: 12 })
    expect(normalized.parts[4]).toMatchObject({ segments: 12, tube: 0.25 })
    expect(normalized.parts[5]).toMatchObject({ segments: 12, profile: [[0.4, 0], [0.5, 1]] })
    expect(normalized.parts[6]).toMatchObject({ segments: 12, radius: 0.1, taper: 1 })
    expect(assemblySpecSchema.safeParse(normalized).success).toBe(true)
  })

  it('rejects genuinely invalid assembly specs after normalization', () => {
    const basePart = { name: 'P', size: [1, 1, 1], paletteIndex: 0 }
    expect(assemblySpecSchema.safeParse(normalizeAssemblySpec({ ...mugAssembly, parts: [] })).success).toBe(false)
    expect(assemblySpecSchema.safeParse(normalizeAssemblySpec({ ...mugAssembly, palette: ['chartreuse-ish'] })).success).toBe(false)
    expect(assemblySpecSchema.safeParse(normalizeAssemblySpec({ ...mugAssembly, parts: [{ ...basePart, primitive: 'lathe' }] })).success).toBe(false)
    expect(assemblySpecSchema.safeParse(normalizeAssemblySpec({ ...mugAssembly, parts: [{ ...basePart, primitive: 'tube' }] })).success).toBe(false)
    expect(assemblySpecSchema.safeParse(normalizeAssemblySpec({ ...mugAssembly, parts: [{ ...basePart, primitive: 'box', paletteIndex: 99 }] })).success).toBe(false)
  })

  it('forwards AbortSignal to config.abortSignal when provided and omits it otherwise', async () => {
    const controller = new AbortController()
    const aiWithSignal = mockAi(JSON.stringify(mugAssembly))
    await generateSpec(aiWithSignal, 'mug', defaultSettings, undefined, undefined, undefined, controller.signal)
    expect(aiWithSignal.models.generateContent.mock.calls[0][0].config.abortSignal).toBe(controller.signal)

    const aiWithoutSignal = mockAi(JSON.stringify(mugAssembly))
    await generateSpec(aiWithoutSignal, 'mug', defaultSettings)
    expect(aiWithoutSignal.models.generateContent.mock.calls[0][0].config).not.toHaveProperty('abortSignal')
  })
})

describe('api handler', () => {
  beforeEach(() => {
    vi.stubEnv('LOCAL_LLM_URL', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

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

  it('accepts matching calibration and rejects mismatched calibration', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    const req = buildGenerateRequest('knight', { ...defaultSettings, seed: 19 })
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

  it('validates refine requests with and without assembly and rejects invalid refine context', async () => {
    const parsedMug = assetSpecSchema.parse(mug)
    const refineLegacy = { spec: parsedMug, snapshot: { mimeType: 'image/png' as const, data: 'AAAA' } }
    const refineWithAssembly = { ...refineLegacy, assembly: mugAssembly }
    expect(refineContextSchema.safeParse(refineLegacy).success).toBe(true)
    expect(refineContextSchema.safeParse(refineWithAssembly).success).toBe(true)
    expect(generateRequestSchema.safeParse({ prompt: '', settings: defaultSettings, refine: refineWithAssembly }).success).toBe(true)

    vi.stubEnv('GEMINI_API_KEY', 'key')
    const badRes = await post({
      prompt: '',
      settings: defaultSettings,
      refine: { spec: parsedMug, snapshot: { mimeType: 'image/gif', data: 'AAAA' } },
    })
    expect(badRes.status).toBe(400)
    expect(await badRes.json()).toHaveProperty('error')
  })

  it('configures transient retries without retrying 429 quota errors', () => {
    expect(aiHttpOptions.timeout).toBeGreaterThan(0)
    expect(aiHttpOptions.retryOptions.attempts).toBeGreaterThanOrEqual(2)
    expect(aiHttpOptions.retryOptions.httpStatusCodes).not.toContain(429)
  })

  it('formats fetch causes, ApiError payloads, and generic errors cleanly', () => {
    const fetchErr = new TypeError('fetch failed', {
      cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
    })
    expect(formatApiError(fetchErr)).toEqual({
      status: 502,
      message: 'fetch failed (UND_ERR_SOCKET: other side closed)',
    })

    const apiErr = new ApiError({
      status: 429,
      message: JSON.stringify({ error: { code: 429, message: 'Quota exceeded.\nMore details' } }),
    })
    expect(formatApiError(apiErr)).toEqual({
      status: 429,
      message: 'Quota exceeded.',
    })

    expect(formatApiError(new Error('boom'))).toEqual({
      status: 502,
      message: 'boom',
    })
  })

  it('uses LOCAL_LLM_URL without requiring GEMINI_API_KEY', async () => {
    vi.stubEnv('LOCAL_LLM_URL', 'http://127.0.0.1:11400')
    vi.stubEnv('LOCAL_LLM_MODEL', '')
    vi.stubEnv('GEMINI_API_KEY', '')
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(mugAssembly) }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await post({ prompt: 'ceramic mug', settings: defaultSettings })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject(solvedMug)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:11400/v1/chat/completions')
    const parsedBody = JSON.parse(init.body)
    expect(parsedBody.model).toBe(defaultLocalModel)
    expect(parsedBody.temperature).toBe(0.4)
    expect(parsedBody.max_tokens).toBe(maxLocalTokens)
    expect(parsedBody.chat_template_kwargs).toEqual({ enable_thinking: true })
    expect(parsedBody.thinking_budget_tokens).toBe(maxLocalThinkingTokens)
    expect(parsedBody).not.toHaveProperty('response_format')
    expect(parsedBody).not.toHaveProperty('dry_multiplier')
    expect(parsedBody).not.toHaveProperty('repeat_penalty')
  })

  it('returns error and attempts on SpecGenerationError', async () => {
    vi.stubEnv('LOCAL_LLM_URL', 'http://127.0.0.1:11400')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"name":"Broken', reasoning_content: 'thinking 1' }, finish_reason: 'length' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'still bad', reasoning_content: 'thinking 2' }, finish_reason: 'stop' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const res = await post({ prompt: 'ceramic mug', settings: defaultSettings })
    expect(res.status).toBe(502)
    const body = (await res.json()) as { error: string; attempts: unknown[] }
    expect(body.error).toContain('invalid spec')
    expect(body.attempts).toEqual([
      {
        attempt: 1,
        text: '{"name":"Broken',
        reasoning: 'thinking 1',
        finishReason: 'MAX_TOKENS',
        problem: 'The response was truncated (MAX_TOKENS) and not valid JSON.',
      },
      {
        attempt: 2,
        text: 'still bad',
        reasoning: 'thinking 2',
        finishReason: 'STOP',
        problem: 'The response was not valid JSON.',
      },
    ])
  })
})

describe('local LLM adapter', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('normalizes OpenAI chat completions URLs', () => {
    expect(completionsUrl('http://127.0.0.1:11400')).toBe('http://127.0.0.1:11400/v1/chat/completions')
    expect(completionsUrl('http://127.0.0.1:11400/')).toBe('http://127.0.0.1:11400/v1/chat/completions')
    expect(completionsUrl('http://127.0.0.1:11400/v1')).toBe('http://127.0.0.1:11400/v1/chat/completions')
    expect(completionsUrl('http://127.0.0.1:11400/v1/chat/completions')).toBe('http://127.0.0.1:11400/v1/chat/completions')
  })

  it('builds OpenAI messages with inline images and merges consecutive same-role turns', () => {
    const messages = buildOpenAIMessages(
      [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
            { text: 'Make a mug' },
          ],
        },
        {
          role: 'user',
          parts: [{ text: 'Previous attempt failed.' }],
        },
      ],
      'System rules',
    )

    expect(messages).toEqual([
      { role: 'system', content: 'System rules' },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
          { type: 'text', text: 'Make a mug' },
          { type: 'text', text: 'Previous attempt failed.' },
        ],
      },
    ])
  })

  it('sends defaultLocalModel with local token cap, thinking enabled without response_format, and maps length finish_reason to MAX_TOKENS', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"name":"Broken' }, finish_reason: 'length' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(mugAssembly) }, finish_reason: 'stop' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const ai = createLocalAi('http://127.0.0.1:11400')
    const result = await generateSpec(ai, 'mug', defaultSettings)
    expect(result).toMatchObject(solvedMug)
    expect(result.attempts).toEqual([
      {
        attempt: 1,
        text: '{"name":"Broken',
        finishReason: 'MAX_TOKENS',
        problem: 'The response was truncated (MAX_TOKENS) and not valid JSON.',
      },
      {
        attempt: 2,
        text: JSON.stringify(mugAssembly),
        finishReason: 'STOP',
      },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(firstBody.model).toBe(defaultLocalModel)
    expect(firstBody.temperature).toBe(0.4)
    expect(firstBody.max_tokens).toBe(maxLocalTokens)
    expect(firstBody.chat_template_kwargs).toEqual({ enable_thinking: true })
    expect(firstBody.thinking_budget_tokens).toBe(maxLocalThinkingTokens)
    expect(firstBody).not.toHaveProperty('response_format')
    expect(firstBody).not.toHaveProperty('dry_multiplier')
    expect(firstBody).not.toHaveProperty('repeat_penalty')

    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(secondBody.messages).toHaveLength(2)
    expect(secondBody.messages[1].role).toBe('user')
    expect(secondBody.messages[1].content).toContain('MAX_TOKENS')
  })

  it('forwards reasoning_content into attempt.reasoning', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(mugAssembly), reasoning_content: 'plan mug body and handle' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const ai = createLocalAi('http://127.0.0.1:11400')
    const result = await generateSpec(ai, 'mug', defaultSettings)
    expect(result.attempts?.[0].reasoning).toBe('plan mug body and handle')
  })
})
