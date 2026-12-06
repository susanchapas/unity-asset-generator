import {
  ApiError,
  type Content,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type GoogleGenAI,
  type Part,
} from '@google/genai'

export const defaultLocalModel = 'gemma4-12b'
export const maxLocalTokens = 4096
export const maxLocalThinkingTokens = 1024

export type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type OpenAIMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | OpenAIContentPart[]
}

export function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) return trimmed
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

function convertPart(part: Part): OpenAIContentPart | null {
  if (part.inlineData?.mimeType && part.inlineData?.data) {
    return {
      type: 'image_url',
      image_url: { url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}` },
    }
  }
  if (typeof part.text === 'string') return { type: 'text', text: part.text }
  return null
}

function toPartArray(content: string | OpenAIContentPart[]): OpenAIContentPart[] {
  if (typeof content !== 'string') return content
  return content ? [{ type: 'text', text: content }] : []
}

function normalizeParts(parts: Part[]): string | OpenAIContentPart[] {
  const converted = parts.map(convertPart).filter((p): p is OpenAIContentPart => p !== null)
  if (converted.every((p) => p.type === 'text')) {
    return converted.map((p) => p.text).join('\n\n')
  }
  return converted
}

export function buildOpenAIMessages(contents: Content[], systemInstruction?: string): OpenAIMessage[] {
  const messages: OpenAIMessage[] = []
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction })
  }

  for (const item of contents) {
    const role: 'user' | 'assistant' = item.role === 'model' ? 'assistant' : 'user'
    const content = normalizeParts(item.parts ?? [])
    const prev = messages[messages.length - 1]
    if (prev && prev.role === role) {
      if (typeof prev.content === 'string' && typeof content === 'string') {
        prev.content = prev.content && content ? `${prev.content}\n\n${content}` : prev.content || content
      } else {
        prev.content = [...toPartArray(prev.content), ...toPartArray(content)]
      }
      continue
    }
    messages.push({ role, content })
  }

  return messages
}

export function createLocalAi(
  baseUrl: string,
  modelName = defaultLocalModel,
  apiKey?: string,
): Pick<GoogleGenAI, 'models'> {
  const url = completionsUrl(baseUrl)

  const generateContent = async (params: GenerateContentParameters): Promise<GenerateContentResponse> => {
    const config = params.config
    const contents = Array.isArray(params.contents) ? (params.contents as Content[]) : []
    const systemInstruction = typeof config?.systemInstruction === 'string' ? config.systemInstruction : undefined
    const body: Record<string, unknown> = {
      model: modelName,
      messages: buildOpenAIMessages(contents, systemInstruction),
      temperature: 0.4,
      chat_template_kwargs: { enable_thinking: true },
      thinking_budget_tokens: maxLocalThinkingTokens,
    }
    if (config?.maxOutputTokens !== undefined) body.max_tokens = Math.min(config.maxOutputTokens, maxLocalTokens)
    if (config?.seed !== undefined) body.seed = config.seed

    const timeoutSignal = AbortSignal.timeout(180_000)
    const signal = config?.abortSignal ? AbortSignal.any([config.abortSignal, timeoutSignal]) : timeoutSignal
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`

    let res: Response
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
    } catch (e) {
      if ((e as { cause?: { code?: unknown } })?.cause?.code === 'ECONNREFUSED') {
        throw new Error(`Local LLM unreachable at ${url} (ECONNREFUSED) — start llama-server first`)
      }
      throw e
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => '')
      throw new ApiError({ status: res.status, message: errorText || `Local LLM error (${res.status})` })
    }

    const data = (await res.json()) as {
      choices?: {
        message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }
        finish_reason?: string | null
      }[]
    }
    const choice = data.choices?.[0]
    const rawFinish = choice?.finish_reason
    const finishReason = rawFinish === 'length' ? 'MAX_TOKENS' : rawFinish ? rawFinish.toUpperCase() : undefined
    const reasoning = choice?.message?.reasoning_content || choice?.message?.reasoning || undefined
    const candidate: Record<string, unknown> = {}
    if (finishReason) candidate.finishReason = finishReason
    if (reasoning) candidate.content = { role: 'model', parts: [{ text: reasoning, thought: true }] }
    return {
      text: choice?.message?.content ?? '',
      ...(Object.keys(candidate).length > 0 ? { candidates: [candidate] } : {}),
    } as GenerateContentResponse
  }

  return { models: { generateContent } } as unknown as Pick<GoogleGenAI, 'models'>
}
