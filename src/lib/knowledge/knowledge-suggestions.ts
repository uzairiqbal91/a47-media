/**
 * ENG-1526 (part B) — suggested Voice and Rules updates from a client's knowledge shelf. SERVER ONLY.
 *
 * Staff ask for a check (one paid model call); each suggestion waits until staff accept or dismiss
 * it. Accepting applies it through the SAME savers the Voice and Rules editors use, with the same
 * follow-on work as the Voice save route:
 *
 *   - Voice: `saveMasterLens`. On a LIVE client the new version does not become the one the writer
 *     reads (`carryDefinitive: false`) — it is a held draft that waits for the Voice review exactly
 *     like a hand edit. During onboarding it carries, and the Rules rebuild is queued, as the route does.
 *   - Rules: `saveGuidelineInPlace`, as an extractor apply. Additions only, never a rewrite.
 *
 * Why not the lens review cards: a run there gates the onboarding Voice step and counts as "reviewed"
 * for a held draft, so a shelf check would have stood in for a real Voice review. Kept apart.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { RESEARCH_SYNTHESIS_SETTINGS } from '@/lib/ai/text-models'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'

import type { BriefSourceItem } from './knowledge-brief-prompt'
import { PromptDocumentBudgetError } from '@/lib/ai/prompt-safety'
import {
  buildSuggestionsPrompt,
  checkSuggestionsReply,
  keepsHeadings,
  locateVoicePassage,
  RULES_FIELDS,
  rulesValueWithAdditions,
  type RulesFieldKey,
  type SuggestionSourceDocs,
} from './knowledge-suggestions-prompt'
import type { KnowledgeSection } from './knowledge-shelf'
import { ShelfError } from './shelf-store'

export const SUGGESTIONS_LEDGER_OPERATION = 'knowledge_suggestions'
const TABLE = 'workspace_knowledge_suggestions'

export interface KnowledgeSuggestion {
  id: string
  target: 'voice' | 'rules'
  voicePassage: string | null
  fieldKey: RulesFieldKey | null
  fieldLabel: string | null
  /** Voice: the replacement passage. Rules: the lines to add. */
  proposed: string | string[]
  reason: string
  evidenceQuote: string
  evidenceItemTitle: string
  status: 'open' | 'accepted' | 'dismissed' | 'stale'
  createdAt: string
}

interface SuggestionRow {
  id: string
  target: 'voice' | 'rules'
  voice_passage: string | null
  field_key: string | null
  proposed: string | string[]
  reason: string
  evidence_quote: string
  evidence_item_title: string
  status: KnowledgeSuggestion['status']
  created_at: string
}

const COLUMNS = 'id, target, voice_passage, field_key, proposed, reason, evidence_quote, evidence_item_title, status, created_at'

function toSuggestion(row: SuggestionRow): KnowledgeSuggestion {
  const key = row.field_key && Object.hasOwn(RULES_FIELDS, row.field_key) ? (row.field_key as RulesFieldKey) : null
  return {
    id: row.id,
    target: row.target,
    voicePassage: row.voice_passage,
    fieldKey: key,
    fieldLabel: key ? RULES_FIELDS[key].label : null,
    proposed: row.proposed,
    reason: row.reason,
    evidenceQuote: row.evidence_quote,
    evidenceItemTitle: row.evidence_item_title,
    status: row.status,
    createdAt: row.created_at,
  }
}

export async function listSuggestions(client: SupabaseClient, workspaceId: string): Promise<KnowledgeSuggestion[]> {
  const { data, error } = await client.from(TABLE).select(COLUMNS).eq('client_workspace_id', workspaceId).order('created_at', { ascending: false }).limit(40)
  if (error) throw new ShelfError(`The suggestions could not be read: ${error.message}`, 500)
  return ((data ?? []) as SuggestionRow[]).map(toSuggestion)
}

/** The current Voice markdown and the allowed Rules fields' values. */
async function readDocs(client: SupabaseClient, workspaceId: string, clientName: string) {
  const [lens, guideline] = await Promise.all([
    getCurrentLensVersion(client, { workspaceId, lensType: 'master' }),
    getCurrentGuidelineVersion(client, { workspaceId }),
  ])
  const voiceMd = lens ? getMasterLensMarkdown({ lens_type: 'master', json_payload: lens.jsonPayload }) : null
  const sections = (guideline?.json_payload as { sections?: Record<string, { fields?: Record<string, { value?: unknown }> }> } | undefined)?.sections
  const rules: SuggestionSourceDocs['rules'] = {}
  for (const key of Object.keys(RULES_FIELDS) as RulesFieldKey[]) {
    const value = sections?.[key.split('.')[0]]?.fields?.[key]?.value
    if (typeof value === 'string' || Array.isArray(value)) rules[key] = value as string | string[]
  }
  return { lens, guideline, docs: { clientName, voiceMd, rules } satisfies SuggestionSourceDocs }
}

/**
 * Compare the shelf with Voice and Rules and store what should change. Earlier OPEN suggestions are
 * marked stale: the new check read the documents as they are now. Staff only (the route checks).
 */
export async function generateSuggestions(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; clientName: string },
  callModel: typeof callOpenRouterWithFinishReason = callOpenRouterWithFinishReason,
): Promise<{ added: number; dropped: number }> {
  const { workspaceId, actorUserId } = params
  const { data, error } = await client
    .from('workspace_knowledge_items')
    .select('id, kind, title, sections')
    .eq('client_workspace_id', workspaceId)
    .eq('is_enabled', true)
    .order('created_at', { ascending: true })
  if (error) throw new ShelfError(`The shelf could not be read: ${error.message}`, 500)
  const items = ((data ?? []) as Array<{ id: string; kind: BriefSourceItem['kind']; title: string; sections: KnowledgeSection[] | null }>)
    .map((row) => ({ ...row, sections: row.sections ?? [] }))
    .filter((item) => item.sections.some((s) => s.text.trim()))
  if (items.length === 0) throw new ShelfError('Switch something on in the shelf first: there is nothing to compare.', 409)

  const { docs } = await readDocs(client, workspaceId, params.clientName)
  let prompt: ReturnType<typeof buildSuggestionsPrompt>
  try {
    prompt = buildSuggestionsPrompt(docs, items)
  } catch (e) {
    if (e instanceof PromptDocumentBudgetError) {
      throw new ShelfError(`This client's ${e.tag === 'master_lens' ? 'Voice' : 'Rules'} document is too long to compare in one pass.`, 422)
    }
    throw e
  }
  const completion = await callModel(prompt.system, prompt.user, {
    model: RESEARCH_SYNTHESIS_SETTINGS.model,
    reasoning: RESEARCH_SYNTHESIS_SETTINGS.reasoning,
    temperature: 0.2,
    maxTokens: 5_000,
    responseFormat: { type: 'json_object' },
    // One attempt: two 150 s tries would fill the route's whole 300 s, and a function killed after a
    // paid call records neither its cost nor its suggestions.
    timeout: 150_000,
    maxRetries: 0,
    tag: 'knowledge.suggestions',
    workspaceId,
  })
  await recordOpenRouterCost(client, { workspaceId, actorUserId, operation: SUGGESTIONS_LEDGER_OPERATION, completion })
  if (completion.finishReason !== 'stop') throw new ShelfError('The check was cut off before it finished. Try again.', 502)
  const checked = checkSuggestionsReply(parseAIResponse(completion.content), docs, items, prompt.labels)

  const { error: staleError } = await client.from(TABLE).update({ status: 'stale' }).eq('client_workspace_id', workspaceId).eq('status', 'open')
  if (staleError) throw new ShelfError(`The earlier suggestions could not be replaced: ${staleError.message}`, 500)
  if (checked.suggestions.length > 0) {
    const { error: insertError } = await client.from(TABLE).insert(
      checked.suggestions.map((s) => ({
        client_workspace_id: workspaceId,
        target: s.target,
        voice_passage: s.target === 'voice' ? s.voicePassage : null,
        field_key: s.target === 'rules' ? s.fieldKey : null,
        proposed: s.proposed,
        reason: s.reason,
        evidence_quote: s.evidenceQuote,
        evidence_item_id: s.itemId,
        evidence_item_title: s.itemTitle,
        created_by: actorUserId,
      })),
    )
    if (insertError) throw new ShelfError(`The suggestions could not be saved: ${insertError.message}`, 500)
  }
  return { added: checked.suggestions.length, dropped: checked.dropped }
}

async function readSuggestion(client: SupabaseClient, workspaceId: string, id: string): Promise<SuggestionRow | null> {
  const { data, error } = await client.from(TABLE).select(COLUMNS).eq('client_workspace_id', workspaceId).eq('id', id).maybeSingle()
  if (error) throw new ShelfError(`That suggestion could not be read: ${error.message}`, 500)
  return (data as SuggestionRow | null) ?? null
}

async function setStatus(client: SupabaseClient, workspaceId: string, id: string, status: KnowledgeSuggestion['status'], actorUserId: string) {
  // Only an OPEN suggestion moves: two people deciding the same card cannot both apply it.
  const { data, error } = await client
    .from(TABLE)
    .update({ status, decided_by: actorUserId, decided_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId)
    .eq('id', id)
    .eq('status', 'open')
    .select('id')
  if (error) throw new ShelfError(`That suggestion could not be updated: ${error.message}`, 500)
  return (data ?? []).length > 0
}

/**
 * Accept or dismiss one suggestion. Staff only (the route checks). `edited` replaces the proposed
 * wording with the staffer's own. A Voice passage that is no longer in the document marks the
 * suggestion stale rather than writing anywhere near where it used to be.
 */
export async function decideSuggestion(
  client: SupabaseClient,
  params: {
    workspaceId: string
    suggestionId: string
    decision: unknown
    edited?: unknown
    actorUserId: string
    actorName: string | null
    live: boolean
    clientName: string
  },
): Promise<KnowledgeSuggestion> {
  const row = await readSuggestion(client, params.workspaceId, params.suggestionId)
  if (!row) throw new ShelfError('That suggestion is gone. Reload to see the newest list.', 404)
  if (row.status !== 'open') throw new ShelfError('That suggestion was already decided.', 409)
  if (params.decision === 'dismiss') {
    if (!(await setStatus(client, params.workspaceId, row.id, 'dismissed', params.actorUserId))) {
      throw new ShelfError('That suggestion was already decided.', 409)
    }
    return toSuggestion({ ...row, status: 'dismissed' })
  }
  if (params.decision !== 'accept') throw new ShelfError('Choose to accept the suggestion or dismiss it.', 400)

  const edited = typeof params.edited === 'string' && params.edited.trim() ? params.edited.trim() : null
  if (row.target === 'rules' && !params.live && (await voiceAcceptedMoments(client, params.workspaceId))) {
    // During onboarding a Voice change rebuilds the Rules from the Voice, a minute or two after it
    // is saved, and that rebuild rewrites these fields on purpose. A Rules line accepted now would be
    // written and then overwritten: wait for the rebuild, then check again.
    throw new ShelfError('The Rules are being rebuilt from the Voice change you just accepted. Check Voice and Rules again in a few minutes.', 409)
  }
  // Claim the card first: a second click, or a colleague, finds it decided and writes nothing.
  if (!(await setStatus(client, params.workspaceId, row.id, 'accepted', params.actorUserId))) {
    throw new ShelfError('That suggestion was already decided.', 409)
  }
  try {
    if (row.target === 'voice') await acceptVoice(client, params, row, edited)
    else await acceptRules(client, params, row, edited)
  } catch (e) {
    // Nothing was written: the card goes back to open — or stale, when its passage has moved or a
    // newer check has replaced it (that check marked every OPEN card stale; this one was claimed).
    const moved = e instanceof ShelfError && e.status === 410
    const status = moved || (await newerCheckExists(client, params.workspaceId, row.created_at)) ? 'stale' : 'open'
    const { error: revertError } = await client
      .from(TABLE)
      .update({ status, decided_by: null, decided_at: null })
      .eq('id', row.id)
      .eq('client_workspace_id', params.workspaceId)
      .eq('status', 'accepted')
    if (revertError) console.error('[knowledge-suggestions] a failed accept could not be reopened', { id: row.id, error: revertError.message })
    if (moved) throw new ShelfError((e as ShelfError).message, 409)
    throw e
  }
  return toSuggestion({ ...row, status: 'accepted' })
}

/** True when a Voice suggestion was accepted in the last few minutes (its Rules rebuild may be running). */
async function voiceAcceptedMoments(client: SupabaseClient, workspaceId: string): Promise<boolean> {
  const { data } = await client
    .from(TABLE)
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('target', 'voice')
    .eq('status', 'accepted')
    .gte('decided_at', new Date(Date.now() - 5 * 60 * 1000).toISOString())
    .limit(1)
  return (data ?? []).length > 0
}

/** True when a check ran after this suggestion's (its cards are the current ones). */
async function newerCheckExists(client: SupabaseClient, workspaceId: string, createdAt: string): Promise<boolean> {
  const { data } = await client.from(TABLE).select('id').eq('client_workspace_id', workspaceId).gt('created_at', createdAt).limit(1)
  return (data ?? []).length > 0
}

async function acceptVoice(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; live: boolean },
  row: SuggestionRow,
  edited: string | null,
) {
  const replacement = edited ?? (typeof row.proposed === 'string' ? row.proposed : '')
  if (!replacement || !row.voice_passage) throw new ShelfError('This suggestion has nothing to apply.', 400)
  if (!keepsHeadings(row.voice_passage, replacement)) {
    throw new ShelfError('Keep the passage\'s headings exactly as they are: change the words under them, or edit the Voice directly.', 400)
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const lens = await getCurrentLensVersion(client, { workspaceId: params.workspaceId, lensType: 'master' })
    const markdown = lens ? getMasterLensMarkdown({ lens_type: 'master', json_payload: lens.jsonPayload }) : null
    if (!lens || !markdown) throw new ShelfError('This client has no Voice document to change.', 409)
    // Already in (an accept retried after it wrote): never apply it a second time.
    if (markdown.includes(replacement)) return
    const passage = locateVoicePassage(markdown, row.voice_passage)
    if (!passage) throw new ShelfError('The Voice passage this suggestion changes has been edited since. Run the check again.', 410)
    const at = markdown.indexOf(passage)
    const saved = await saveMasterLens(client, {
      workspaceId: params.workspaceId,
      lensId: lens.lensId,
      expectedVersion: lens.versionNumber,
      masterLensMd: `${markdown.slice(0, at)}${replacement}${markdown.slice(at + passage.length)}`,
      changedByUserId: params.actorUserId,
      // As the Voice save route: on a live client, a held draft that waits for the Voice review.
      carryDefinitive: !params.live,
    })
    if (saved.status === 'stale') continue
    if (saved.status === 'validation_error') {
      throw new ShelfError(`That change would remove parts the writer needs (${saved.missing.join(', ')}). Edit it, or change the Voice directly.`, 422)
    }
    if (saved.status !== 'ok') throw new ShelfError('This client has no Voice document to change.', 409)
    // As the Voice save route: during onboarding the Rules are rebuilt from the new Voice.
    if (!params.live) {
      await enqueueGuidelineRegen({ workspaceId: params.workspaceId, lensId: lens.lensId, versionId: saved.versionId, savedByUserId: params.actorUserId, savedFromLiveWorkspace: false })
    }
    return
  }
  throw new ShelfError('The Voice document kept changing. Try again.', 409)
}

async function acceptRules(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; actorName: string | null },
  row: SuggestionRow,
  edited: string | null,
) {
  const key = row.field_key as RulesFieldKey
  if (!Object.hasOwn(RULES_FIELDS, key)) throw new ShelfError('This suggestion names a Rules field we do not change.', 400)
  const spec = RULES_FIELDS[key]
  const additions = edited
    ? (spec.list ? edited.split(/\n+/) : [edited]).map((line) => line.trim()).filter(Boolean)
    : (Array.isArray(row.proposed) ? row.proposed : [String(row.proposed)])
  if (additions.length === 0) throw new ShelfError('This suggestion has nothing to add.', 400)
  const sectionId = key.split('.')[0]
  for (let attempt = 0; attempt < 2; attempt++) {
    const version = await getCurrentGuidelineVersion(client, { workspaceId: params.workspaceId })
    if (!version) throw new ShelfError('This client has no Rules document yet.', 409)
    const sections = (version.json_payload as { sections?: Record<string, { fields?: Record<string, { value?: unknown }> }> } | undefined)?.sections
    const value = rulesValueWithAdditions(sections?.[sectionId]?.fields?.[key]?.value, additions, spec.list)
    const result = await saveGuidelineInPlace(client, {
      versionId: version.id,
      jsonPayloadPatch: { sections: { [sectionId]: { fields: { [key]: { value } } } } } as never,
      expectedVersion: (version as { version: number }).version,
      // A staffer approved this line: an account manager's confirmation, as the facts path records.
      editSource: 'am_inline',
      actor: { userId: params.actorUserId, displayName: params.actorName },
    })
    if (result.status === 'stale' || result.status === 'not_current') continue
    if (result.status !== 'ok') throw new ShelfError(`The Rules document did not take the change (${result.status}).`, 500)
    if (result.droppedKeys.some((dropped) => dropped.key.includes(key))) {
      throw new ShelfError('The Rules document did not take the change. Add it in Rules directly.', 500)
    }
    return
  }
  throw new ShelfError('The Rules document kept changing. Try again.', 409)
}
