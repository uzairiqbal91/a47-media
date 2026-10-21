/**
 * ENG-1524 (ENG-1505 piece 8, 1/5) — a client's knowledge shelf: the files, notes, ideas and past
 * posts the agents read to know the client. This module is the shape and the limits, and nothing
 * else: it imports nothing, so the Brand Setup card (ENG-1525) can share it with the routes.
 *
 * Storage and access live in `shelf-store.ts` and `shelf-access.ts` (server only).
 */

export type KnowledgeItemKind = 'file' | 'note' | 'idea' | 'post'
export type KnowledgeFileKind = 'pdf' | 'docx' | 'pptx'

export interface KnowledgeSection {
  label: string
  text: string
}

/** One row of `workspace_knowledge_items`, as the list route returns it (the text stays server-side). */
export interface KnowledgeItemSummary {
  id: string
  kind: KnowledgeItemKind
  fileKind: KnowledgeFileKind | null
  title: string
  /** The first few hundred characters, so a row can be recognised without opening it. */
  preview: string
  charCount: number
  pageCount: number | null
  truncated: boolean
  sourceUrl: string | null
  postedAt: string | null
  isEnabled: boolean
  createdAt: string
}

/** The private bucket a shelf file lives in. Keys are `{workspaceId}/{uuid}.{ext}`. */
export const KNOWLEDGE_BUCKET = 'client-knowledge'

/** Items one client's shelf may hold. A shelf past this is a dump, not a brief. */
export const SHELF_MAX_ITEMS = 200
/** Matches the bucket's `file_size_limit` and the chat's document cap. */
export const SHELF_MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * How much of one file is kept. Larger than the chat's caps (50 pages, 22 KB), which are sized for one
 * tool result: the shelf keeps a client's file for good and later reads it in pieces.
 */
export const SHELF_DOCUMENT_LIMITS = {
  maxPages: 150,
  maxTextBytes: 300_000,
  deadlineMs: 50_000,
} as const

/** Longest pasted text per kind. A post's cap is Instagram's own caption limit. */
export const SHELF_TEXT_MAX_CHARS: Readonly<Record<Exclude<KnowledgeItemKind, 'file'>, number>> = {
  note: 20_000,
  idea: 4_000,
  post: 2_200,
}

/** The "pull recent Instagram posts" read: the brand's last posts, up to half a year back. */
export const SHELF_POST_PULL = {
  limit: 20,
  windowHours: 180 * 24,
  captionChars: SHELF_TEXT_MAX_CHARS.post,
  maxChargeUsd: 0.15,
} as const

export const SHELF_FILE_TYPES: Readonly<Record<string, KnowledgeFileKind>> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

/** The picker's `accept` list: types, then extensions for files a cloud drive hands over untyped. */
export const SHELF_FILE_ACCEPT = [...Object.keys(SHELF_FILE_TYPES), '.pdf', '.docx', '.pptx'].join(',')

/**
 * The file kind a picked file declares: its browser type when it is one of ours, else the one its
 * extension names. Null when it is not a shelf file. The bytes are sniffed at finalize either way.
 */
export function shelfFileKind(contentType: string, name = ''): KnowledgeFileKind | null {
  const byType = SHELF_FILE_TYPES[contentType.trim().toLowerCase()]
  if (byType) return byType
  const ext = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase()
  return ext === 'pdf' || ext === 'docx' || ext === 'pptx' ? ext : null
}

/** The content type a file of this kind is stored under (the bucket refuses any other). */
export function shelfContentType(kind: KnowledgeFileKind): string {
  return Object.entries(SHELF_FILE_TYPES).find(([, value]) => value === kind)![0]
}

/** Collapse runs of spaces and blank lines and drop control characters Postgres refuses in jsonb. */
export function tidyShelfText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A title for an item with none: its first words, cut on a word boundary. */
export function titleFromText(text: string, max = 80): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trim()}…`
}

/**
 * Where a fact found on the shelf points back to: the client's Knowledge screen. A relative path, so
 * the Rules editor links to it; the writer's fact block names it as the client's own material
 * (`confirmed-facts-resolver.ts`), never as a web source.
 */
export function brandSetupHrefForKnowledge(workspaceId: string): string {
  return `/w/${workspaceId}/brand?screen=knowledge`
}

export function sectionsCharCount(sections: readonly KnowledgeSection[]): number {
  return sections.reduce((sum, section) => sum + section.text.length, 0)
}

export function previewOf(sections: readonly KnowledgeSection[], max = 280): string {
  return titleFromText(sections.map((section) => section.text).join(' '), max)
}
