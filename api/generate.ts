import { ApiError, GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { generateSpec, SpecGenerationError } from '../src/gemini/generate.ts'
import { createLocalAi, defaultLocalModel } from '../src/gemini/local.ts'
import { generateRequestSchema } from '../src/spec/contracts.ts'

const json = (body: unknown, status = 200) => Response.json(body, { status })

export const aiHttpOptions = {
  timeout: 120_000,
  retryOptions: {
    attempts: 3,
    initialDelay: 1,
    maxDelay: 5,
    httpStatusCodes: [408, 500, 502, 503, 504],
  },
}

function extractApiErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } }
    if (typeof parsed?.error?.message === 'string') {
      const line = parsed.error.message.split(/\r?\n/).find((l) => l.trim())
      if (line) return line.trim()
    }
  } catch {}
  return raw
}

export function formatApiError(e: unknown): { message: string; status: number } {
  if (e instanceof ApiError) {
    return {
      message: extractApiErrorMessage(e.message),
      status: e.status >= 400 && e.status < 500 ? e.status : 502,
    }
  }
  if (e instanceof Error) {
    const cause = e.cause as { code?: unknown; message?: unknown } | undefined
    const code = typeof cause?.code === 'string' ? cause.code : undefined
    const causeMessage = e.cause instanceof Error ? e.cause.message : typeof cause?.message === 'string' ? cause.message : undefined
    const detail = code && causeMessage
      ? causeMessage.includes(code) ? causeMessage : `${code}: ${causeMessage}`
      : code ?? causeMessage
    return { message: detail ? `${e.message} (${detail})` : e.message, status: 502 }
  }
  return { message: 'Generation failed', status: 502 }
}

export default {
  async fetch(req: Request) {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

    const localUrl = process.env.LOCAL_LLM_URL?.trim()
    const apiKey = process.env.GEMINI_API_KEY
    if (!localUrl && !apiKey) return json({ error: 'GEMINI_API_KEY is not configured' }, 500)

    const body = generateRequestSchema.safeParse(await req.json().catch(() => null))
    if (!body.success) return json({ error: z.prettifyError(body.error) }, 400)

    const ai = localUrl
      ? createLocalAi(localUrl, process.env.LOCAL_LLM_MODEL?.trim() || defaultLocalModel, process.env.LOCAL_LLM_API_KEY)
      : new GoogleGenAI({ apiKey: apiKey!, httpOptions: aiHttpOptions })

    try {
      return json(
        await generateSpec(
          ai,
          body.data.prompt,
          body.data.settings,
          body.data.image,
          body.data.calibration,
          body.data.refine,
          req.signal,
        ),
      )
    } catch (e) {
      if (req.signal.aborted) return json({ error: 'Request cancelled' }, 499)
      console.error('[api/generate]', e)
      const { message, status } = formatApiError(e)
      return json({ error: message, ...(e instanceof SpecGenerationError ? { attempts: e.attempts } : {}) }, status)
    }
  },
}
