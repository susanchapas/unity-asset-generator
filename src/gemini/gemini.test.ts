import { ThinkingLevel } from '@google/genai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../../api/generate.ts'
import { defaultSettings } from '../spec/contracts.ts'
import knight from '../spec/samples/knight.json'
import mug from '../spec/samples/mug.json'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'
import { buildGenerateRequest, requestSpec } from './client.ts'
import { generateSpec, model } from './generate.ts'
import { buildSystemPrompt, buildUserPrompt } from './prompt.ts'

const mockAi = (...texts: string[]) => {
  const generateContent = vi.fn()
  texts.forEach((text) => generateContent.mockResolvedValueOnce({ text }))
  return { models: { generateContent } } as never as Parameters<typeof generateSpec>[0] & {
    models: { generateContent: typeof generateContent }
  }
}

const invalid = JSON.stringify({ ...mug, palette: [] })

describe('prompts', () => {
  it('documents the required JSON contract and primitive fields in the system prompt', () => {
    for (const assetType of ['prop', 'character'] as const) {
      const sys = buildSystemPrompt(assetType)
      expect(sys).toContain('paletteIndex')
      expect(sys).toContain('taper')
      expect(sys).toContain('tube')
      expect(sys).toContain('segments')
    }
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
    expect(buildSystemPrompt()).toContain('Toadstool Mushroom')
  })

  it('builds character system and user prompts with character rules and budget', () => {
    const sys = buildSystemPrompt('character')
    expect(sys).toContain('A-pose')
    expect(sys).toContain('+Z')
    expect(sys).toContain('64')
    expect(sys).toContain('capsule')
    expect(sys).toContain('LeftUpperArm')
    expect(sys).toContain('Nintendo')
    expect(sys).toContain('Golden Puppy')
    expect(sys).toContain('Chibi Bear')

    const user = buildUserPrompt('goblin warrior', { ...defaultSettings, assetType: 'character', platform: 'desktop' })
    expect(user).toContain('character')
    expect(user).toContain('4,000')
    expect(user).toContain('X=0 symmetry')
  })

  it('defaults to rounded calibration and avoids character-only details on props', () => {
    const defaultCal = buildPromptCalibration('cozy chest', defaultSettings)
    expect(defaultCal.tags.roundness).toBe('rounded')

    const intricateProp = buildPromptCalibration('teapot', { ...defaultSettings, assetType: 'prop', detail: 0.8 })
    expect(intricateProp.directives.detail).not.toContain('paws')
    expect(intricateProp.directives.detail).not.toMatch(/\btail\b/)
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
    expect(ai.models.generateContent.mock.calls[0][0].config.systemInstruction).toContain('Chibi Bear')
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
    expect(call.config.responseMimeType).toBe('application/json')
    expect(call.config.responseJsonSchema).toBeUndefined()
    expect(call.config.responseSchema).toBeUndefined()
    expect(call.config.seed).toBe(777)
    expect(call.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.MEDIUM })
    expect(call.config.httpOptions).toEqual({ timeout: 90_000 })
    expect(call.contents[0].parts[0].text).toBe(calibration.calibratedPrompt)
  })

  it('normalizes recoverable palette color formats without retrying', async () => {
    const recoverable = {
      ...mug,
      palette: [' #abc ', 'd9a066', '0x112233', '#445566ff', 'rgb(255, 128, 0)', '#d97d38 (wood)', '#d97d38struct', 'warm tan: #a86636'],
    }
    const ai = mockAi(JSON.stringify(recoverable))
    const result = await generateSpec(ai, 'mug', defaultSettings)
    expect(result.palette).toEqual(['#aabbcc', '#d9a066', '#112233', '#445566', '#ff8000', '#d97d38', '#d97d38', '#a86636'])
    expect(ai.models.generateContent).toHaveBeenCalledOnce()
  })

  it('parses markdown-fenced JSON responses without retrying', async () => {
    const ai = mockAi(`\`\`\`json\n${JSON.stringify(mug)}\n\`\`\``)
    await expect(generateSpec(ai, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(ai.models.generateContent).toHaveBeenCalledOnce()
  })

  it('still rejects and retries on non-color or invalid-length hex palette strings', async () => {
    const badPalette = { ...mug, palette: ['gold', '#12345', '#1234567'] }
    const ai = mockAi(JSON.stringify(badPalette), JSON.stringify(mug))
    await expect(generateSpec(ai, 'mug', defaultSettings)).resolves.toEqual(mug)
    expect(ai.models.generateContent).toHaveBeenCalledTimes(2)
    const retryMsg = ai.models.generateContent.mock.calls[1][0].contents[2].parts[0].text
    expect(retryMsg).toContain('palette.0')
    expect(retryMsg).toContain('palette.1')
    expect(retryMsg).toContain('palette.2')
  })

  it('preserves candidate model content and nudges seed on retry', async () => {
    const candidateContent = {
      role: 'model',
      parts: [{ thoughtSignature: 'sig-1', text: invalid }],
    }
    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({ text: invalid, candidates: [{ content: candidateContent }] })
      .mockResolvedValueOnce({ text: JSON.stringify(mug) })
    const ai = { models: { generateContent } } as never as Parameters<typeof generateSpec>[0]

    await expect(generateSpec(ai, 'mug', { ...defaultSettings, seed: 777 })).resolves.toEqual(mug)
    expect(generateContent).toHaveBeenCalledTimes(2)
    expect(generateContent.mock.calls[0][0].config.seed).toBe(777)
    expect(generateContent.mock.calls[1][0].config.seed).toBe(778)
    expect(generateContent.mock.calls[1][0].contents[1]).toEqual(candidateContent)
  })

  it('forwards an AbortSignal to config.abortSignal', async () => {
    const controller = new AbortController()
    const ai = mockAi(JSON.stringify(mug))
    await expect(generateSpec(ai, 'mug', defaultSettings, undefined, undefined, controller.signal)).resolves.toEqual(mug)
    expect(ai.models.generateContent.mock.calls[0][0].config.abortSignal).toBe(controller.signal)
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
})
