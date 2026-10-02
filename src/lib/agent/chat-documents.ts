/**
 * ENG-978 — a PDF or Word report attached in the agent chat: its STORED text. SERVER ONLY, and no
 * parser here — the text was extracted once, at upload, by `chat-document-extract.ts` and stored
 * beside the file as `{file}.json`. Everything after that (`read_attachment`, the own-copy check)
 * reads it through this module, so no parser runs in the agent's workflow step and every reader sees
 * exactly the same words.
 *
 * WHAT AN ATTACHED REPORT IS. The operator's own material — like copy they paste — never a citable
 * source: it is not a fetched page, so it has no URL a reader could check. Content made from it goes
 * through the own-copy path (ENG-977): the passage the piece uses is passed as `operator_copy`, the
 * writer writes from it, the number check pools it, and a claim no source backs is flagged for the
 * reviewer. {@link loadConversationDocumentTexts} is how that path counts the report as the operator's
 * words.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { CHAT_ATTACHMENT_CARRY_TTL_MS, type ChatDocumentKind } from '@/lib/agent/chat-attachments'
import { TRANSIENT_DOCUMENT_BUCKET, resolveWorkspaceDocumentReference } from '@/lib/workspace/workspace-references'

/** The text stored beside an uploaded document. Versioned so a later shape can tell an old one apart. */
export interface ChatDocumentText {
  v: 1
  name: string
  kind: ChatDocumentKind
  /** Pages in the PDF; null for a Word file (it has no fixed pages). */
  total_pages: number | null
  /** Pages actually read (a PDF past `CHAT_DOCUMENT_MAX_PAGES` is read from the start). */
  pages_read: number | null
  /** True when pages or text were left unread because of a cap. */
  truncated: boolean
  /** The text in reading order: one entry per page for a PDF, per ~section for a Word file. */
  sections: Array<{ label: string; text: string }>
}

/** Where a document's extracted text is stored: beside it, as `{object}.json`. */
export function documentTextObjectPath(objectPath: string): string {
  return `${objectPath}.json`
}

function parseStoredText(raw: unknown): ChatDocumentText | null {
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as Partial<ChatDocumentText>
  if (doc.v !== 1 || !Array.isArray(doc.sections)) return null
  const sections = doc.sections.flatMap((section) => (
    section && typeof section.text === 'string' && typeof section.label === 'string'
      ? [{ label: section.label, text: section.text }]
      : []
  ))
  return {
    v: 1,
    name: typeof doc.name === 'string' ? doc.name : 'document',
    kind: doc.kind === 'docx' ? 'docx' : 'pdf',
    total_pages: typeof doc.total_pages === 'number' ? doc.total_pages : null,
    pages_read: typeof doc.pages_read === 'number' ? doc.pages_read : null,
    truncated: doc.truncated === true,
    sections,
  }
}

export type StoredDocumentLoad =
  | { ok: true; document: ChatDocumentText; path: string }
  | { ok: false; reason: 'not_a_document' | 'wrong_workspace' | 'expired' }

/**
 * The stored text of ONE attached document, through the workspace guard. `path` is the attachment's
 * `{bucket}/{workspaceId}/{uuid}.{ext}` as the manifest lists it.
 */
export async function loadStoredDocumentText(
  client: SupabaseClient,
  rawPath: string,
  workspaceId: string,
): Promise<StoredDocumentLoad> {
  const checked = resolveWorkspaceDocumentReference(rawPath, workspaceId)
  if (!checked.ok) return { ok: false, reason: checked.reason === 'wrong_workspace' ? 'wrong_workspace' : 'not_a_document' }
  const objectPath = checked.ref.path.endsWith('.json') ? checked.ref.path.slice(0, -'.json'.length) : checked.ref.path
  try {
    const { data, error } = await client.storage.from(TRANSIENT_DOCUMENT_BUCKET).download(documentTextObjectPath(objectPath))
    if (error || !data) return { ok: false, reason: 'expired' }
    const document = parseStoredText(JSON.parse(await data.text()))
    return document ? { ok: true, document, path: `${TRANSIENT_DOCUMENT_BUCKET}/${objectPath}` } : { ok: false, reason: 'expired' }
  } catch {
    return { ok: false, reason: 'expired' }
  }
}

/** A stored document's whole text, sections joined in order. */
export function documentFullText(document: ChatDocumentText): string {
  return document.sections.map((section) => section.text).join('\n\n')
}

/** Most documents a conversation's own-copy check reads (the per-turn attachment cap is 4). */
const MAX_CONVERSATION_DOCUMENTS = 8
const CONVERSATION_TASKS_READ = 40

/**
 * ENG-978 — the text of every document the operator attached in this conversation (or this turn, with
 * no conversation), newest first, for the own-copy check: a report they attached is their own words as
 * much as copy they pasted. Read from `agent_tasks.input.attachments` — what the operator's own upload
 * put there, re-checked against the workspace — never from anything the model said. Documents past
 * the 24-hour upload window are gone and read as nothing. Null when the turns could not be read.
 */
export async function loadConversationDocumentTexts(
  client: SupabaseClient,
  input: { workspaceId: string; taskId: string; conversationId?: string | null; now?: number },
): Promise<Array<{ name: string; text: string }> | null> {
  const since = new Date((input.now ?? Date.now()) - CHAT_ATTACHMENT_CARRY_TTL_MS).toISOString()
  let query = client
    .from('agent_tasks')
    .select('id, created_at, attachments:input->attachments')
    .eq('workspace_id', input.workspaceId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(CONVERSATION_TASKS_READ)
  query = input.conversationId ? query.eq('conversation_id', input.conversationId) : query.eq('id', input.taskId)
  const { data, error } = await query
  if (error) return null
  const paths: string[] = []
  for (const row of (data ?? []) as Array<{ attachments?: unknown }>) {
    if (!Array.isArray(row.attachments)) continue
    for (const entry of row.attachments) {
      const path = entry && typeof entry === 'object' ? (entry as { path?: unknown }).path : null
      if (typeof path === 'string' && !paths.includes(path)) paths.push(path)
    }
  }
  const documents = paths
    .filter((path) => resolveWorkspaceDocumentReference(path, input.workspaceId).ok)
    .slice(0, MAX_CONVERSATION_DOCUMENTS)
  const loaded = await Promise.all(documents.map((path) => loadStoredDocumentText(client, path, input.workspaceId)))
  return loaded.flatMap((result) => (result.ok ? [{ name: result.document.name, text: documentFullText(result.document) }] : []))
}
