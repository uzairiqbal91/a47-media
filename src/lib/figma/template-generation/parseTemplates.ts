import { parseAIResponse } from '@/lib/ai/openrouter'
import type { GeneratedTemplate } from './types'

/**
 * Parse the LLM response into an array of GeneratedTemplate. Handles both
 * bare arrays and common `{ templates: [...] }` / `{ <anyKey>: [...] }`
 * wrappers the model sometimes emits despite `responseFormat: json_object`.
 */
export function parseGeneratedTemplates(response: string): GeneratedTemplate[] | null {
  let parsed = parseAIResponse<GeneratedTemplate[]>(response)

  if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.templates)) {
      parsed = obj.templates as GeneratedTemplate[]
    } else {
      const arrVal = Object.values(obj).find(v => Array.isArray(v))
      if (arrVal) parsed = arrVal as GeneratedTemplate[]
    }
  }

  if (!parsed || !Array.isArray(parsed) || parsed.length === 0) {
    return null
  }

  return parsed
}
