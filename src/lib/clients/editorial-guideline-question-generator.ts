import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  OPERATIONAL_QUESTION_GENERATOR_PROMPT,
  wrapUserContent,
} from '@/lib/ai'
import type {
  EditorialGuidelinePayload,
  OperationalQuestionSet,
  OperationalQuestionBlock,
} from './editorial-guideline-types'

/**
 * Business logic for `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions` (U5).
 *
 * Reads the current draft editorial guideline payload and the master house
 * lens markdown; produces a 6-block operational interview question set
 * tailored to fields whose markers are NEEDS_INTERVIEW or
 * INFERRED_NEEDS_VALIDATION.
 *
 * Pure of side effects beyond the LLM call. The route layer is responsible
 * for patching the result into json_payload.question_set via the save path
 * (CAS-locked).
 *
 * Per-block validation: block_id must be one of '1'..'6'. Blocks with
 * invalid ids are dropped (best-effort recovery — the AM still sees most of
 * the question set rather than nothing).
 */

const QUESTION_GEN_MAX_TOKENS = 8192
const QUESTION_GEN_TEMPERATURE = 0.5
const QUESTION_GEN_TIMEOUT_MS = 150_000
const QUESTION_GEN_MAX_RETRIES = 1

const PAYLOAD_MAX_CHARS = 30_000
const MASTER_LENS_MAX_CHARS = 20_000

const VALID_BLOCK_IDS = new Set<OperationalQuestionBlock['block_id']>([
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
])

export type QuestionGenResult =
  | { status: 'ok'; questionSet: OperationalQuestionSet }
  | { status: 'ai_error'; message: string }
  | { status: 'parse_error'; message: string }

export interface QuestionGenParams {
  currentPayload: EditorialGuidelinePayload
  masterLensMarkdown: string
}

export async function generateOperationalQuestions(
  client: SupabaseClient,
  params: QuestionGenParams,
): Promise<QuestionGenResult> {
  void client

  // ─── 1. Build wrapped user content ───
  const payloadBlock = wrapUserContent(
    'current_payload',
    safeJsonStringify(params.currentPayload),
    PAYLOAD_MAX_CHARS,
  )
  const masterLensBlock = wrapUserContent(
    'master_lens',
    params.masterLensMarkdown ?? '',
    MASTER_LENS_MAX_CHARS,
  )

  const userPrompt = `CURRENT_PAYLOAD and MASTER_LENS follow.

${payloadBlock}

${masterLensBlock}

Now produce the operational question set per the system prompt. Probes target ONLY fields whose marker is "NEEDS_INTERVIEW" or "INFERRED_NEEDS_VALIDATION". Six fixed blocks; omit any block that has zero eligible probes. JSON only.`

  // ─── 2. Call AI ───
  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(
      OPERATIONAL_QUESTION_GENERATOR_PROMPT,
      userPrompt,
      {
        maxTokens: QUESTION_GEN_MAX_TOKENS,
        temperature: QUESTION_GEN_TEMPERATURE,
        timeout: QUESTION_GEN_TIMEOUT_MS,
        maxRetries: QUESTION_GEN_MAX_RETRIES,
      },
    )
  } catch (err) {
    return { status: 'ai_error', message: (err as Error).message }
  }

  // ─── 3. Parse + light validation ───
  const parsed = parseAIResponse<{
    generated_at?: string
    blocks?: unknown
  }>(aiOutput)
  if (!parsed || typeof parsed !== 'object') {
    return {
      status: 'parse_error',
      message: 'Operational Question Generator returned a non-JSON response.',
    }
  }

  const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : []
  const cleanedBlocks: OperationalQuestionBlock[] = []
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const blockIdRaw = r.block_id
    const blockId =
      typeof blockIdRaw === 'string' ? blockIdRaw : String(blockIdRaw ?? '')
    if (!VALID_BLOCK_IDS.has(blockId as OperationalQuestionBlock['block_id'])) {
      console.log(
        `[editorial-guideline-question-generator] dropping block with invalid block_id=${JSON.stringify(blockIdRaw)}`,
      )
      continue
    }
    const blockTitle = typeof r.block_title === 'string' ? r.block_title : ''
    const probesRaw = Array.isArray(r.probes) ? r.probes : []
    const probes = probesRaw.flatMap(probe => {
      if (!probe || typeof probe !== 'object') return []
      const p = probe as Record<string, unknown>
      const targets = Array.isArray(p.targets)
        ? (p.targets.filter(t => typeof t === 'string') as string[])
        : []
      const question = typeof p.question === 'string' ? p.question : ''
      if (!question || targets.length === 0) return []
      return [
        {
          targets,
          question,
          ...(typeof p.rationale === 'string' ? { rationale: p.rationale } : {}),
        },
      ]
    })
    if (probes.length === 0) continue
    cleanedBlocks.push({
      block_id: blockId as OperationalQuestionBlock['block_id'],
      block_title: blockTitle,
      probes,
    })
  }

  const questionSet: OperationalQuestionSet = {
    generated_at:
      typeof parsed.generated_at === 'string' && parsed.generated_at.length > 0
        ? parsed.generated_at
        : new Date().toISOString(),
    blocks: cleanedBlocks,
  }

  return { status: 'ok', questionSet }
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value ?? null, null, 2)
  } catch {
    return 'null'
  }
}
