/**
 * Phase 1 — AI script generation for audio-lab experiments.
 * Wraps callOpenRouter + parseAIResponse with configurable overrides.
 */

import { callOpenRouter, parseAIResponse, getAudioFormatPrompt, getAudioFormatMaxTokens } from '@/lib/ai'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'
import type { RunData } from './fetch-run'
import type { AudioLabConfig } from './config'
import { resolvePromptOverride } from './config'

export interface ScriptResult {
  script: AudioScriptOutput | PodcastScriptOutput
  rawResponse: string
  format: string
  segmentCount: number
  wordCount: number
}

export async function generateScript(
  runData: RunData,
  config: AudioLabConfig
): Promise<ScriptResult> {
  const formatName = config.format || runData.formatSpecName

  // Resolve system prompt
  const promptOverride = resolvePromptOverride(config.script.systemPromptOverride)
  const systemPrompt = promptOverride || getAudioFormatPrompt(formatName)

  if (!systemPrompt) {
    throw new Error(
      `No audio prompt found for format "${formatName}". ` +
      `Valid formats: "Audio Short", "Audio Essay", "Podcast (2-person, 5-10 min)". ` +
      `Use --format to override.`
    )
  }

  // Resolve max tokens
  const maxTokens = config.script.maxTokens || getAudioFormatMaxTokens(formatName)

  // Assemble user prompt (matches production content route format)
  const userPrompt = buildUserPrompt(runData, formatName)

  console.log(`[Script] Generating with ${config.script.model} (temp=${config.script.temperature}, maxTokens=${maxTokens})...`)

  const rawResponse = await callOpenRouter(systemPrompt, userPrompt, {
    temperature: config.script.temperature,
    maxTokens,
    model: config.script.model,
  })

  // Parse JSON from AI response
  let parsed: unknown
  try {
    parsed = parseAIResponse(rawResponse)
  } catch (e) {
    throw new Error(
      `Failed to parse AI response as JSON. ` +
      `The raw response has been saved to raw-response.txt for debugging. ` +
      `Error: ${e instanceof Error ? e.message : e}`
    )
  }

  // Validate script type
  if (isPodcastScriptOutput(parsed)) {
    const script = parsed as PodcastScriptOutput
    const segmentCount = script.script.segments.length
    const wordCount = script.generation_meta?.word_count || 0
    console.log(`[Script] Done. ${segmentCount} segments, ~${wordCount} words (Podcast format).`)
    return { script, rawResponse, format: formatName, segmentCount, wordCount }
  }

  if (isAudioScriptOutput(parsed)) {
    const script = parsed as AudioScriptOutput
    const segmentCount = script.script.segments.length
    const wordCount = script.generation_meta?.word_count || 0
    console.log(`[Script] Done. ${segmentCount} segments, ~${wordCount} words.`)
    return { script, rawResponse, format: formatName, segmentCount, wordCount }
  }

  throw new Error(
    'AI returned valid JSON but it does not match AudioScriptOutput or PodcastScriptOutput schema. ' +
    'Check raw-response.txt for the full output.'
  )
}

function buildUserPrompt(runData: RunData, formatName: string): string {
  return `
## SOURCE ARTICLE
**Title:** ${runData.articleTitle}

${runData.articleContent || '(No article content available)'}

---

## APPROVED STORYBOARD
${runData.storyboard ? JSON.stringify(runData.storyboard, null, 2) : '(No storyboard available — generate a free-form script based on the article.)'}

---

## CREATOR LENS
${runData.lensMarkdown}

---

## FORMAT SPECIFICATION
Format: ${formatName}
${JSON.stringify(runData.formatDetails, null, 2)}

---

Using the storyboard as your narrative outline, produce a word-for-word broadcast script following the segment count and duration targets specified in your system prompt. Return structured JSON matching the schema defined in your system prompt.
`.trim()
}
