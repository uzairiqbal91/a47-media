/**
 * ENG-1551 — a brand book (guidelines PDF on the knowledge shelf) read into the values a brand is
 * built from: colour codes, heading and body fonts, logo rules and tone, each with the page it
 * came from. Staff accept, edit or ignore each one; an accepted colour or font becomes the brand's
 * own (it beats anything guessed from the website or posts). Tone is never applied here: it goes
 * through the House Lens review, which already reads the same PDF from the shelf.
 *
 * Measured 28 Oct on a 7-page test book with known answers: Gemini 4 Argon, given the PDF itself,
 * returned every printed colour code with its page, both fonts with their roles, every logo rule
 * and the tone notes, and estimated a code-less swatch within a few steps (1.5¢).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouterPdf, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { BRAND_COLOR_ROLES, isBrandHex, type BrandColorRole } from '@/lib/brand/brand-color-overrides'
import { KNOWLEDGE_BUCKET, SHELF_MAX_FILE_BYTES } from '@/lib/knowledge/knowledge-shelf'

export const BRAND_BOOK_MODEL = 'google/gemini-4-argon'
/** A reading still "running" after this was abandoned (the function ended): another may start. */
export const BRAND_BOOK_STALE_MS = 10 * 60_000
const SIGNED_URL_SECONDS = 60 * 60

export type BrandBookKind = 'colour' | 'font' | 'logo_clear_space' | 'logo_minimum_size' | 'logo_dont' | 'tone'
export type BookColourRole = 'primary' | 'secondary' | 'accent' | 'neutral'
export type FontMatch = { fontId: string; kind: 'catalog' | 'upload'; family: string }
export type BrandBookValue = {
  id: string
  kind: BrandBookKind
  page: number
  reliability: 'read' | 'suggested'
  decision: { state: 'open' | 'accepted' | 'edited' | 'ignored'; at: string | null; by?: string | null }
  colour?: { name: string; hex: string | null; rgb: string | null; cmyk: string | null; pantone: string | null; role: BookColourRole | null; read: 'printed' | 'from_swatch'; appliedAs: BrandColorRole | null }
  font?: { family: string; weights: string[]; role: 'heading' | 'body' | 'other'; match: FontMatch | null }
  text?: string
}

export class BrandBookError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

const READ_SYSTEM = [
  'You read a brand guidelines PDF (a brand book) and fill a fixed form. Only report what the document states or shows; never guess.',
  'Reply as JSON:',
  '{"colours":[{"name":"…","hex":"#RRGGBB"|null,"rgb":"…"|null,"cmyk":"…"|null,"pantone":"…"|null,"role":"primary"|"secondary"|"accent"|"neutral"|null,"page":n,"read":"printed"|"from_swatch"}],',
  ' "fonts":[{"family":"…","weights":["…"],"role":"heading"|"body"|"other","page":n}],',
  ' "logo":{"clearSpace":{"text":"…","page":n}|null,"minimumSize":{"text":"…","page":n}|null,"donts":[{"text":"…","page":n}]},',
  ' "tone":[{"text":"…","page":n}]}',
  '"page" is the page number in the PDF (1 = first page). "read":"printed" when the hex code is printed; "from_swatch" when you estimated it from a swatch with no code printed.',
  'Colours: the brand palette only, not colours inside photos. Fonts: the typefaces the book names for the brand. Tone: what the book says about how the brand writes or speaks, in its own words.',
].join('\n')

type RawReply = {
  colours?: Array<Record<string, unknown>>
  fonts?: Array<Record<string, unknown>>
  logo?: { clearSpace?: Record<string, unknown> | null; minimumSize?: Record<string, unknown> | null; donts?: Array<Record<string, unknown>> } | null
  tone?: Array<Record<string, unknown>>
}

/** The model's reading of the PDF, untrusted until `toValues` checks it. */
export async function readBrandBookPdf(pdf: Buffer, attribution?: CostAttribution): Promise<RawReply> {
  const completion = await callOpenRouterPdf(
    READ_SYSTEM,
    { base64: pdf.toString('base64'), filename: 'brand-book.pdf' },
    'Fill the form from this brand book.',
    { model: BRAND_BOOK_MODEL, temperature: 0, maxTokens: 16_000, timeout: 150_000, responseFormat: { type: 'json_object' }, tag: 'brand-book.read', attribution },
  )
  // A reply cut short parses into a plausible half form (see callOpenRouterVisionWithFinishReason).
  if (completion.finishReason && completion.finishReason !== 'stop') throw new BrandBookError('The brand book was too long to read in one go.', 422)
  const reply = parseAIResponse<RawReply>(completion.content)
  if (!reply || typeof reply !== 'object') throw new BrandBookError('The brand book could not be read.', 502)
  return reply
}

const text = (value: unknown, max = 300) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const optional = (value: unknown, max = 80) => text(value, max) || null
const pageOf = (value: unknown, pageCount: number | null) => {
  const page = typeof value === 'number' ? Math.round(value) : Number.NaN
  return page >= 1 && (pageCount == null || page <= pageCount) ? page : null
}
const normal = (family: string) => family.toLowerCase().replace(/[^a-z0-9]+/g, '')

export type FontCandidates = {
  catalog: Array<{ id: string; family_name: string; font_weight: number }>
  uploads: Array<{ id: string; family_name: string; font_weight: number }>
}

/** The brand's upload of that family, else the catalog's, at the weight nearest the role's. */
export function matchFont(family: string, role: 'heading' | 'body' | 'other', candidates: FontCandidates): FontMatch | null {
  const weight = role === 'heading' ? 700 : 400
  const key = normal(family)
  for (const [kind, rows] of [['upload', candidates.uploads], ['catalog', candidates.catalog]] as const) {
    const same = rows.filter((row) => normal(row.family_name) === key)
    if (same.length === 0) continue
    const best = same.reduce((a, b) => (Math.abs(b.font_weight - weight) < Math.abs(a.font_weight - weight) ? b : a))
    return { fontId: best.id, kind, family: best.family_name }
  }
  return null
}

/**
 * The checked form as values to decide. Anything without a real page is dropped; codes the model
 * estimated from a swatch, and logo clear space and minimum size, are only ever "suggested".
 */
export function toValues(reply: RawReply, input: { pageCount: number | null; fonts: FontCandidates }): BrandBookValue[] {
  const open = { state: 'open' as const, at: null }
  const values: BrandBookValue[] = []
  const seenHex = new Set<string>()
  for (const raw of Array.isArray(reply.colours) ? reply.colours : []) {
    const page = pageOf(raw.page, input.pageCount)
    const code = typeof raw.hex === 'string' ? raw.hex.trim().replace(/^#?/, '#') : null
    const hex = isBrandHex(code) ? code.toUpperCase() : null
    const name = text(raw.name, 80)
    const key = hex ?? `name:${normal(name)}`
    if (!page || (!hex && !name) || seenHex.has(key)) continue
    seenHex.add(key)
    const read = raw.read === 'printed' && hex ? 'printed' : 'from_swatch'
    const role = (['primary', 'secondary', 'accent', 'neutral'] as const).find((r) => r === raw.role) ?? null
    values.push({
      id: `colour-${values.length}`, kind: 'colour', page, reliability: read === 'printed' ? 'read' : 'suggested', decision: open,
      colour: { name: name || hex!, hex, rgb: optional(raw.rgb), cmyk: optional(raw.cmyk), pantone: optional(raw.pantone), role, read, appliedAs: null },
    })
  }
  const seenFonts = new Set<string>()
  for (const raw of Array.isArray(reply.fonts) ? reply.fonts : []) {
    const page = pageOf(raw.page, input.pageCount)
    const family = text(raw.family, 80)
    const role = raw.role === 'heading' || raw.role === 'body' ? raw.role : 'other'
    if (!page || !family || seenFonts.has(`${normal(family)}:${role}`)) continue
    seenFonts.add(`${normal(family)}:${role}`)
    const weights = Array.isArray(raw.weights) ? raw.weights.map((w) => text(w, 30)).filter(Boolean).slice(0, 8) : []
    values.push({ id: `font-${values.length}`, kind: 'font', page, reliability: 'read', decision: open, font: { family, weights, role, match: matchFont(family, role, input.fonts) } })
  }
  const line = (kind: BrandBookKind, raw: Record<string, unknown> | null | undefined, reliability: 'read' | 'suggested') => {
    const page = pageOf(raw?.page, input.pageCount)
    const said = text(raw?.text, 500)
    if (page && said) values.push({ id: `${kind}-${values.length}`, kind, page, reliability, decision: open, text: said })
  }
  line('logo_clear_space', reply.logo?.clearSpace, 'suggested')
  line('logo_minimum_size', reply.logo?.minimumSize, 'suggested')
  for (const raw of Array.isArray(reply.logo?.donts) ? reply.logo!.donts! : []) line('logo_dont', raw, 'read')
  for (const raw of Array.isArray(reply.tone) ? reply.tone : []) line('tone', raw, 'read')
  return values
}

async function loadFontCandidates(service: SupabaseClient, input: { workspaceId: string; brandKitId: string }): Promise<FontCandidates> {
  const [{ data: catalog }, { data: uploads }] = await Promise.all([
    service.from('system_font_catalog').select('id, family_name, font_weight').eq('status', 'active').eq('font_style', 'normal').limit(1000),
    service.from('brand_kit_fonts').select('id, family_name, font_weight').eq('brand_kit_id', input.brandKitId).eq('client_workspace_id', input.workspaceId).eq('status', 'active').eq('font_style', 'normal'),
  ])
  return { catalog: (catalog ?? []) as FontCandidates['catalog'], uploads: (uploads ?? []) as FontCandidates['uploads'] }
}

type ShelfPdf = { id: string; title: string; storage_path: string; page_count: number | null; file_kind: string | null }

async function shelfPdf(service: SupabaseClient, workspaceId: string, itemId: string): Promise<ShelfPdf> {
  const { data, error } = await service
    .from('workspace_knowledge_items')
    .select('id, title, storage_path, page_count, file_kind')
    .eq('id', itemId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new BrandBookError(`The shelf could not be read: ${error.message}`, 500)
  const item = data as ShelfPdf | null
  if (!item || item.file_kind !== 'pdf' || !item.storage_path) throw new BrandBookError('Choose a PDF from this brand\'s knowledge shelf.', 400)
  return item
}

/**
 * Starts a reading. Null when one is already running for the brand (the caller says 409); a
 * reading abandoned for more than 10 minutes is marked failed first, so it never blocks for good.
 */
export async function startBrandBookReading(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; knowledgeItemId: string; actorUserId: string },
): Promise<{ readingId: string } | null> {
  const item = await shelfPdf(service, input.workspaceId, input.knowledgeItemId)
  const stale = new Date(Date.now() - BRAND_BOOK_STALE_MS).toISOString()
  await service.from('brand_book_readings')
    .update({ status: 'failed', error: 'The reading stopped before it finished. Try again.', updated_at: new Date().toISOString() })
    .eq('brand_kit_id', input.brandKitId)
    .eq('status', 'running')
    .lt('updated_at', stale)
  const { data, error } = await service.from('brand_book_readings').insert({
    brand_kit_id: input.brandKitId,
    client_workspace_id: input.workspaceId,
    knowledge_item_id: item.id,
    document_title: item.title.slice(0, 200),
    page_count: item.page_count,
    status: 'running',
    started_by: input.actorUserId,
  }).select('id').single()
  if (error?.code === '23505') return null
  if (error || !data) throw new BrandBookError(`The reading could not start: ${error?.message ?? 'no row'}`, 500)
  return { readingId: (data as { id: string }).id }
}

/** Reads the PDF and stores what it found (or why it failed) on the reading. Never throws. */
export async function runBrandBookReading(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; knowledgeItemId: string; readingId: string },
): Promise<void> {
  try {
    const item = await shelfPdf(service, input.workspaceId, input.knowledgeItemId)
    const { data: file } = await service.storage.from(KNOWLEDGE_BUCKET).download(item.storage_path)
    if (!file) throw new BrandBookError('The PDF could not be read back from the shelf.', 500)
    const pdf = Buffer.from(await file.arrayBuffer())
    if (pdf.length > SHELF_MAX_FILE_BYTES) throw new BrandBookError('The PDF is larger than 20 MB.', 400)
    const [reply, fonts] = await Promise.all([
      readBrandBookPdf(pdf, { workspaceId: input.workspaceId }),
      loadFontCandidates(service, input),
    ])
    const values = toValues(reply, { pageCount: item.page_count, fonts })
    const { error } = await service.from('brand_book_readings')
      .update({ status: 'ready', error: null, found_values: values, updated_at: new Date().toISOString() })
      .eq('id', input.readingId)
    if (error) throw new Error(error.message)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[brand-book] reading failed', { readingId: input.readingId, error: message })
    await service.from('brand_book_readings').update({
      status: 'failed',
      error: error instanceof BrandBookError && error.status < 500 ? message : 'The brand book could not be read. Try again in a few minutes.',
      updated_at: new Date().toISOString(),
    }).eq('id', input.readingId)
  }
}

type ReadingRow = {
  id: string
  status: 'running' | 'ready' | 'failed'
  error: string | null
  knowledge_item_id: string | null
  document_title: string
  page_count: number | null
  found_values: BrandBookValue[]
  updated_at: string
}

export type BrandBookView = {
  status: 'none' | 'running' | 'ready' | 'failed'
  readingId: string | null
  error: string | null
  updatedAt: string | null
  document: { knowledgeItemId: string | null; title: string; pageCount: number | null; fileUrl: string | null } | null
  values: BrandBookValue[]
}

const READING_COLUMNS = 'id, status, error, knowledge_item_id, document_title, page_count, found_values, updated_at'

/** The brand's latest reading, with a signed link to its PDF for the page thumbnails. */
export async function readLatestBrandBook(service: SupabaseClient, input: { workspaceId: string; brandKitId: string }): Promise<BrandBookView> {
  const { data, error } = await service.from('brand_book_readings')
    .select(READING_COLUMNS)
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new BrandBookError(`The reading could not be read: ${error.message}`, 500)
  const row = data as ReadingRow | null
  if (!row) return { status: 'none', readingId: null, error: null, updatedAt: null, document: null, values: [] }
  const abandoned = row.status === 'running' && Date.now() - new Date(row.updated_at).getTime() > BRAND_BOOK_STALE_MS
  let fileUrl: string | null = null
  if (row.knowledge_item_id) {
    const { data: item } = await service.from('workspace_knowledge_items').select('storage_path').eq('id', row.knowledge_item_id).eq('client_workspace_id', input.workspaceId).maybeSingle()
    const path = (item as { storage_path?: string | null } | null)?.storage_path
    if (path) fileUrl = (await service.storage.from(KNOWLEDGE_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS)).data?.signedUrl ?? null
  }
  return {
    status: abandoned ? 'failed' : row.status,
    readingId: row.id,
    error: abandoned ? 'The reading stopped before it finished. Try again.' : row.error,
    updatedAt: row.updated_at,
    document: { knowledgeItemId: row.knowledge_item_id, title: row.document_title, pageCount: row.page_count, fileUrl },
    values: row.status === 'ready' ? row.found_values : [],
  }
}

export type BrandBookDecision = {
  action: 'accept' | 'edit' | 'ignore'
  colourRole?: string
  hex?: string
  fontId?: string
  fontKind?: string
  text?: string
}

/** Parses a decision body. Null when it is not one. */
export function parseBrandBookDecision(body: unknown): BrandBookDecision | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  if (raw.action !== 'accept' && raw.action !== 'edit' && raw.action !== 'ignore') return null
  const pick = (key: string, max: number) => (typeof raw[key] === 'string' ? (raw[key] as string).trim().slice(0, max) : undefined)
  return { action: raw.action, colourRole: pick('colourRole', 20), hex: pick('hex', 7), fontId: pick('fontId', 40), fontKind: pick('fontKind', 10), text: pick('text', 500) }
}

/**
 * One value accepted, edited or ignored. A colour or font is applied to the brand; logo rules are
 * recorded on the reading; tone is refused (it goes through the House Lens review).
 */
export async function decideBrandBookValue(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; readingId: string; valueId: string; decision: BrandBookDecision; actorUserId: string },
): Promise<BrandBookValue> {
  const { data, error } = await service.from('brand_book_readings')
    .select(READING_COLUMNS)
    .eq('id', input.readingId)
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (error) throw new BrandBookError(`The reading could not be read: ${error.message}`, 500)
  const row = data as ReadingRow | null
  if (!row || row.status !== 'ready') throw new BrandBookError('That reading is not ready.', 404)
  const index = row.found_values.findIndex((value) => value.id === input.valueId)
  if (index < 0) throw new BrandBookError('That value is not in this reading.', 404)
  const value: BrandBookValue = structuredClone(row.found_values[index]!)
  const { action } = input.decision
  if (action === 'ignore' && (value.decision.state === 'accepted' || value.decision.state === 'edited') && (value.kind === 'colour' || value.kind === 'font')) {
    throw new BrandBookError('This is already applied to the brand. Choose another value for its place instead.', 409)
  }
  if (value.kind === 'tone' && action !== 'ignore') {
    throw new BrandBookError('Tone goes through the House Lens review: run the knowledge check, which reads this brand book.', 400)
  }
  if (action !== 'ignore') {
    if (value.kind === 'colour') await applyColour(service, input, value)
    else if (value.kind === 'font') await applyFont(service, input, value, row.id)
    else if (action === 'edit') {
      if (!input.decision.text) throw new BrandBookError('Give the corrected wording.', 400)
      value.text = input.decision.text
    }
  }
  value.decision = { state: action === 'accept' ? 'accepted' : action === 'edit' ? 'edited' : 'ignored', at: new Date().toISOString(), by: input.actorUserId }
  const next = row.found_values.map((old, i) => {
    if (i === index) return value
    // A colour now applied in this role replaces whichever colour of the reading held it before.
    if (value.colour?.appliedAs && old.colour?.appliedAs === value.colour.appliedAs) return { ...old, colour: { ...old.colour, appliedAs: null } }
    return old
  })
  // Only over the version read: two people deciding at once must not overwrite each other.
  const { data: saved, error: saveError } = await service.from('brand_book_readings')
    .update({ found_values: next, updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('updated_at', row.updated_at)
    .select('id')
  if (saveError) throw new BrandBookError(`The decision could not be saved: ${saveError.message}`, 500)
  if (!saved || saved.length === 0) throw new BrandBookError('Someone else just changed this reading. Reload and try again.', 409)
  return value
}

async function applyColour(service: SupabaseClient, input: { workspaceId: string; brandKitId: string; decision: BrandBookDecision }, value: BrandBookValue) {
  const colour = value.colour!
  const hex = input.decision.action === 'edit' ? input.decision.hex : colour.hex
  if (!isBrandHex(hex)) throw new BrandBookError('Give the colour as a hex code like #0B2545.', 400)
  const asked = input.decision.colourRole
  const role = (BRAND_COLOR_ROLES as readonly string[]).includes(asked ?? '')
    ? asked as BrandColorRole
    : colour.role && colour.role !== 'neutral' ? colour.role : null
  if (!role) throw new BrandBookError('Choose where this colour goes: primary, secondary, accent, background or text.', 400)
  // In place, in the database: two accepts at once both land (ENG-1551 review).
  const { data, error } = await service.rpc('brand_kit_set_color_override', { p_brand_kit_id: input.brandKitId, p_role: role, p_hex: hex })
  if (error || data == null) throw new BrandBookError(`The colour could not be saved: ${error?.message ?? 'brand kit not found'}`, 500)
  colour.hex = hex.toUpperCase()
  colour.appliedAs = role
}

async function applyFont(service: SupabaseClient, input: { workspaceId: string; brandKitId: string; decision: BrandBookDecision; actorUserId: string }, value: BrandBookValue, readingId: string) {
  const font = value.font!
  if (font.role === 'other') throw new BrandBookError('Only heading and body fonts can be applied.', 400)
  let match = font.match
  if (input.decision.action === 'edit') {
    const kind = input.decision.fontKind === 'upload' ? 'upload' : input.decision.fontKind === 'catalog' ? 'catalog' : null
    if (!input.decision.fontId || !kind) throw new BrandBookError('Choose the font to use instead.', 400)
    const table = kind === 'catalog' ? 'system_font_catalog' : 'brand_kit_fonts'
    let query = service.from(table).select('id, family_name').eq('id', input.decision.fontId).eq('status', 'active')
    if (kind === 'upload') query = query.eq('client_workspace_id', input.workspaceId)
    const { data } = await query.maybeSingle()
    if (!data) throw new BrandBookError('That font is not one this brand can use.', 404)
    match = { fontId: (data as { id: string }).id, kind, family: (data as { family_name: string }).family_name }
  }
  if (!match) throw new BrandBookError('Not in our fonts: upload it, or choose a close one.', 409)
  const { error } = await service.from('brand_kit_font_selections').upsert({
    brand_kit_id: input.brandKitId,
    client_workspace_id: input.workspaceId,
    role: font.role,
    system_font_id: match.kind === 'catalog' ? match.fontId : null,
    uploaded_font_id: match.kind === 'upload' ? match.fontId : null,
    selection_source: 'manual',
    match_confidence: 1,
    detection_metadata: { from: 'brand_book', readingId, page: value.page, family: font.family },
    created_by: input.actorUserId,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'brand_kit_id,role' })
  if (error) throw new BrandBookError(`The font could not be saved: ${error.message}`, 500)
  font.match = match
}
