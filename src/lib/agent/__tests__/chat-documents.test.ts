/**
 * ENG-978 — a PDF or Word report attached in chat reaches the agent.
 *
 * Before: the picker took images and videos only, so the report never arrived ("I received the A47
 * logo, but not the Social Growth Report"). These pin each hop a report now takes: the guard and the
 * manifest, `read_attachment` reading the text stored at upload (free, and small enough for the
 * durable ledger), and the own-copy check counting a passage of the report as the operator's words.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: () => {
      throw new Error('a document read must never call a vision model')
    },
    callOpenRouter: () => {
      throw new Error('unexpected live callOpenRouter from chat-documents.test.ts')
    },
  }
})

import type { SupabaseClient } from '@supabase/supabase-js'
import { executeReadAttachment } from '@/lib/agent/agent-tools'
import { attachmentManifestFor, attachmentOnlyMessage, chatDocumentContentType, CHAT_DOCUMENT_ACCEPT } from '@/lib/agent/chat-attachments'
import { CHAT_DOCUMENT_MAX_TEXT_BYTES } from '@/lib/agent/chat-document-limits'
import { sectionBytes } from '@/lib/agent/chat-document-extract'
import {
  documentTextObjectPath,
  loadConversationDocumentTexts,
  loadStoredDocumentText,
  type ChatDocumentText,
} from '@/lib/agent/chat-documents'
import { parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { projectSafeEffectResult, MAX_SAFE_EFFECT_RESULT_BYTES } from '@/lib/agent/durable/safe-effect-result'
import {
  TRANSIENT_DOCUMENT_BUCKET,
  resolveChatAttachmentReference,
  resolveWorkspaceReference,
} from '@/lib/workspace/workspace-references'
import { ownCopyAsk } from '@/lib/content/own-copy'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const UUID = '9f3b2c1d-0000-4000-8000-abcdefabcdef'
const DOC_PATH = `${TRANSIENT_DOCUMENT_BUCKET}/${WS}/${UUID}.pdf`

const REPORT: ChatDocumentText = {
  v: 1,
  name: 'Social Growth Report.pdf',
  kind: 'pdf',
  total_pages: 2,
  pages_read: 2,
  truncated: false,
  sections: [
    { label: 'page 1', text: 'Social Growth Report Q3. Followers rose 18% to 24,000 across Instagram and LinkedIn.' },
    { label: 'page 2', text: 'Engagement held at 4.2%, and 3 of 5 campaigns beat their target.' },
  ],
}

/** Storage holding `{path}.json` documents, plus the `agent_tasks` rows the conversation read selects. */
function fakeClient(opts: {
  stored?: Record<string, ChatDocumentText>
  tasks?: Array<{ id: string; attachments: unknown }>
  tasksError?: boolean
}) {
  const downloads: string[] = []
  const rpc = vi.fn(async () => ({ data: null, error: null }))
  const filters: Array<[string, unknown]> = []
  const client = {
    rpc,
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          downloads.push(`${bucket}/${path}`)
          const doc = opts.stored?.[`${bucket}/${path}`]
          return doc
            ? { data: new Blob([JSON.stringify(doc)]), error: null }
            : { data: null, error: { message: 'Object not found' } }
        },
      }),
    },
    from: (table: string) => {
      expect(table).toBe('agent_tasks')
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([column, value])
          return query
        },
        gte: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve: (value: unknown) => unknown) => resolve(opts.tasksError
          ? { data: null, error: { message: 'offline' } }
          : { data: opts.tasks ?? [], error: null }),
      }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient, downloads, rpc, filters }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('the picker and the guard', () => {
  it('offers PDF and .docx, and names a file by its extension when the browser leaves it untyped', () => {
    expect(CHAT_DOCUMENT_ACCEPT).toContain('application/pdf')
    expect(CHAT_DOCUMENT_ACCEPT).toContain('.docx')
    expect(chatDocumentContentType('Report.PDF', '')).toBe('application/pdf')
    expect(chatDocumentContentType('Report.docx', 'application/octet-stream'))
      .toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(chatDocumentContentType('Report.doc', 'application/msword')).toBeNull()
    expect(chatDocumentContentType('Report.docm', '')).toBeNull()
  })

  it('a document travels as a chat attachment but is never a reference image', () => {
    expect(resolveChatAttachmentReference(DOC_PATH, WS).ok).toBe(true)
    expect(resolveWorkspaceReference(DOC_PATH, WS)).toEqual({ ok: false, reason: 'not_own_storage' })
    expect(resolveChatAttachmentReference(`${TRANSIENT_DOCUMENT_BUCKET}/${OTHER_WS}/${UUID}.pdf`, WS))
      .toEqual({ ok: false, reason: 'wrong_workspace' })
  })

  it('finalize accepts only this workspace\'s pdf/docx upload keys', () => {
    expect(parseUploadObjectPath(`${WS}/${UUID}.pdf`, WS, ['pdf', 'docx'])).toBe(`${WS}/${UUID}.pdf`)
    expect(parseUploadObjectPath(`${WS}/${UUID}.docx`, WS, ['pdf', 'docx'])).toBe(`${WS}/${UUID}.docx`)
    expect(parseUploadObjectPath(`${WS}/${UUID}.mp4`, WS, ['pdf', 'docx'])).toBeNull()
    expect(parseUploadObjectPath(`${OTHER_WS}/${UUID}.pdf`, WS, ['pdf', 'docx'])).toBeNull()
    // The video route's default set is unchanged.
    expect(parseUploadObjectPath(`${WS}/${UUID}.pdf`, WS)).toBeNull()
    expect(parseUploadObjectPath(`${WS}/${UUID}.mp4`, WS)).toBe(`${WS}/${UUID}.mp4`)
  })
})

describe('the manifest', () => {
  it('names the report, routes it to read_attachment and operator_copy, and rules out research', () => {
    const turn = attachmentManifestFor('make a carousel from this report, only use its figures', [
      { path: DOC_PATH, name: 'Social Growth Report.pdf' },
    ])
    expect(turn).toContain(`- ${DOC_PATH} (Social Growth Report.pdf)`)
    expect(turn).toContain('read_attachment')
    expect(turn).toContain('operator_copy')
    expect(turn).toMatch(/do NOT call research_topic/)
    // operator_copy is carousel-only: the model is told so, and to ask rather than research otherwise.
    expect(turn).toMatch(/Only a carousel can be made straight from a report/)
    expect(turn).toContain('the first 50 pages')
    expect(turn).toContain('about 20,000 characters')
    // A report is not an image: it must not be offered as a style reference.
    expect(turn).not.toContain('reference image')
  })

  it('an attachment-only message counts documents', () => {
    expect(attachmentOnlyMessage([{ path: DOC_PATH }])).toBe('Attached 1 document.')
    expect(attachmentOnlyMessage([{ path: DOC_PATH }, { path: `agent-chat-attachments/${WS}/a.png` }]))
      .toBe('Attached 1 document and 1 reference image.')
  })
})

describe('read_attachment on a report', () => {
  it('returns the stored text page by page, free, with no vision call', async () => {
    const { client, rpc, downloads } = fakeClient({
      stored: { [`${TRANSIENT_DOCUMENT_BUCKET}/${documentTextObjectPath(`${WS}/${UUID}.pdf`)}`]: REPORT },
    })
    const res = await executeReadAttachment({ path: DOC_PATH }, { workspaceId: WS, actorUserId: 'user-1' }, client)
    expect(res.success).toBe(true)
    expect(rpc).not.toHaveBeenCalled()
    expect(downloads).toEqual([`${TRANSIENT_DOCUMENT_BUCKET}/${WS}/${UUID}.pdf.json`])
    const data = res.data as { description: string; path: string; note: string; document: { sections: unknown[]; truncated: boolean } }
    expect(data.path).toBe(DOC_PATH)
    expect(data.description).toBe('"Social Growth Report.pdf" (PDF, 2 pages; read in full).')
    expect(data.document.sections).toEqual(REPORT.sections)
    expect(data.note).toMatch(/never list it as a source/)
    expect(data.note).toMatch(/operator_copy/)
  })

  it('reaches the model through both contract layers, and a full-size read fits the durable ledger', () => {
    // A report filled to the byte cap, in Arabic (two bytes a character) with newlines (two once escaped).
    const sections: Array<{ label: string; text: string }> = []
    let used = 0
    for (let n = 1; used < CHAT_DOCUMENT_MAX_TEXT_BYTES; n++) {
      const section = { label: `page ${n}`, text: 'نمو المتابعين\n'.repeat(200).slice(0, 2_000) }
      if (used + sectionBytes(section) > CHAT_DOCUMENT_MAX_TEXT_BYTES) break
      sections.push(section)
      used += sectionBytes(section)
    }
    const tool = getAgentToolRegistration('read_attachment')!
    const safe = tool.renderSafeResult({
      success: true,
      data: {
        description: '"Big.pdf" (PDF, 50 pages; read pages 1–9 only).',
        path: DOC_PATH,
        document: { name: 'Big.pdf', kind: 'pdf', total_pages: 50, pages_read: sections.length, truncated: true, sections },
        note: 'n'.repeat(700),
      },
    }) as { data: { document: { sections: unknown[] } } }
    expect(safe.data.document.sections).toEqual(sections)
    const projected = projectSafeEffectResult(safe)
    expect(Buffer.byteLength(JSON.stringify(projected))).toBeLessThan(MAX_SAFE_EFFECT_RESULT_BYTES)
  })

  it('an expired upload and a sibling client\'s path are refused in plain words', async () => {
    const { client } = fakeClient({})
    const expired = await executeReadAttachment({ path: DOC_PATH }, { workspaceId: WS, actorUserId: 'u' }, client)
    expect(expired).toEqual({ success: false, error: expect.stringContaining('kept for about 24 hours') })
    const sibling = await executeReadAttachment(
      { path: `${TRANSIENT_DOCUMENT_BUCKET}/${OTHER_WS}/${UUID}.pdf` },
      { workspaceId: WS, actorUserId: 'u' },
      client,
    )
    expect(sibling).toEqual({ success: false, error: expect.stringContaining('different client') })
  })
})

describe('loadStoredDocumentText / loadConversationDocumentTexts', () => {
  it('reads the stored text through the workspace guard', async () => {
    const { client } = fakeClient({
      stored: { [`${TRANSIENT_DOCUMENT_BUCKET}/${WS}/${UUID}.pdf.json`]: REPORT },
    })
    await expect(loadStoredDocumentText(client, DOC_PATH, WS)).resolves.toMatchObject({ ok: true, path: DOC_PATH })
    await expect(loadStoredDocumentText(client, DOC_PATH, OTHER_WS)).resolves.toEqual({ ok: false, reason: 'wrong_workspace' })
    await expect(loadStoredDocumentText(client, `agent-chat-attachments/${WS}/a.png`, WS))
      .resolves.toEqual({ ok: false, reason: 'not_a_document' })
  })

  it('collects every report attached in the conversation, and nothing else', async () => {
    const { client, filters } = fakeClient({
      stored: { [`${TRANSIENT_DOCUMENT_BUCKET}/${WS}/${UUID}.pdf.json`]: REPORT },
      tasks: [
        { id: 't2', attachments: [{ path: `agent-chat-attachments/${WS}/logo.png` }] },
        { id: 't1', attachments: [{ path: DOC_PATH, name: 'Social Growth Report.pdf' }, { path: `${TRANSIENT_DOCUMENT_BUCKET}/${OTHER_WS}/${UUID}.pdf` }] },
      ],
    })
    const texts = await loadConversationDocumentTexts(client, { workspaceId: WS, taskId: 't2', conversationId: 'c1' })
    expect(texts).toEqual([{ name: 'Social Growth Report.pdf', text: `${REPORT.sections[0].text}\n\n${REPORT.sections[1].text}` }])
    expect(filters).toEqual(expect.arrayContaining([['workspace_id', WS], ['conversation_id', 'c1']]))
  })

  it('a failed read of the turns is null, never "no reports"', async () => {
    const { client } = fakeClient({ tasksError: true })
    await expect(loadConversationDocumentTexts(client, { workspaceId: WS, taskId: 't', conversationId: 'c' })).resolves.toBeNull()
  })
})

describe('the own-material ask', () => {
  it('"only use its figures" about an attached report keeps the piece to the report', () => {
    expect(ownCopyAsk('make a carousel from this report, only use its figures')).toBe('story')
    expect(ownCopyAsk('use only the attached figures')).toBe('story')
    expect(ownCopyAsk('make a carousel from this report')).toBeNull()
  })
})
