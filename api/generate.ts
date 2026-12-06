import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { generateSpec } from '../src/gemini/generate.ts'
import { generateRequestSchema } from '../src/spec/contracts.ts'

const json = (body: unknown, status = 200) => Response.json(body, { status })

export default {
  async fetch(req: Request) {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) return json({ error: 'GEMINI_API_KEY is not configured' }, 500)

    const body = generateRequestSchema.safeParse(await req.json().catch(() => null))
    if (!body.success) return json({ error: z.prettifyError(body.error) }, 400)

    try {
      return json(
        await generateSpec(
          new GoogleGenAI({ apiKey }),
          body.data.prompt,
          body.data.settings,
          body.data.image,
          body.data.calibration,
          body.data.refine,
        ),
      )
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'Generation failed' }, 502)
    }
  },
}
