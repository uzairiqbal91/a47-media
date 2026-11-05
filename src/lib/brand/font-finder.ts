/**
 * ENG-1552 — "find my fonts": the brand's own headline and body text, matched to the 3 closest
 * fonts a brand can use (the catalog and the brand's own uploads).
 *
 * Measured 28 Oct on 56 samples of 16 catalog families: shown the sample crop next to a numbered
 * sheet of the same words in every candidate font, Gemini 4 Argon put the right family in its top 3
 * 93% of the time (first 68%, right kind of type 100%); Gemini 3.6 Flash 71%, GPT-6 Sol 79%, Claude
 * Sonnet 4.5 11%, and the silhouette matcher (`match-carousel-font.ts`) 20%, which is chance.
 *
 * A match is never "the" font: the brand's real font is rarely one we carry. Each match says how
 * consistently it ranked across the brand's samples, and staff judge the crop by eye.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { geminiBoxToNormalized } from '@/lib/content/carousel-seedream-canva-vision'
import { registerOverlayFonts, renderTextBox } from '@/lib/content/overlay-text-layer'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { ONE_OFF_SET_ORIGIN } from '@/lib/brand/reference-sets'

export const FONT_FINDER_MODEL = 'google/gemini-4-argon'
/** Static Latin faces of every catalog family (`scripts/build-catalog-static-fonts.py`). */
export const CATALOG_STATIC_DIR = path.join(process.cwd(), 'public', 'fonts', 'catalog-static')

export type FontRole = 'heading' | 'body'
export type FontBox = { x: number; y: number; width: number; height: number }
export type PictureSource = { kind: 'instagram' | 'reference'; label: string; postedAt: string | null }
export type BrandPicture = { assetId: string; storagePath: string; from: PictureSource }
export type TextSample = { role: FontRole; picture: BrandPicture; text: string; box: FontBox; crop: Buffer }
export type SheetFace = {
  /** The id a pick saves: a `system_font_catalog` row or a `brand_kit_fonts` row. */
  fontId: string
  kind: 'catalog' | 'upload'
  family: string
  category: string
  weight: 400 | 700
  data: Buffer
}
export type FontMatch = { face: SheetFace; confidence: number; closeness: 'closest' | 'similar' | 'loose' }
export type RoleSuggestion = { samples: TextSample[]; matches: FontMatch[] }
export type FontFinderResult = { picturesRead: number; roles: Record<FontRole, RoleSuggestion | null> }

/** Pictures read per run: the brand's own posts first, then onboarding references. */
const MAX_PICTURES = 8
/** Samples matched per role. More agree better, each costs a look. */
const MAX_SAMPLES = 3
const SAMPLE_WORDS_MAX_CHARS = 32
/** The letters the catalog's static faces carry (`build-catalog-static-fonts.py` subsets to these). */
const LATIN = /^[\u0020-\u007E\u00A0-\u00FF\u2000-\u206F\u2026\u20AC]+$/

/** The brand's own recent Instagram pictures, then its onboarding reference pictures. */
export async function loadBrandPictures(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; limit?: number },
): Promise<BrandPicture[]> {
  const limit = input.limit ?? MAX_PICTURES
  const { data: posted, error } = await service
    .from('brand_kit_asset_sources')
    .select('asset_id, source_timestamp, source_post_url, brand_kit_assets!inner(storage_path, kind, client_workspace_id)')
    .eq('brand_kit_id', input.brandKitId)
    .eq('brand_kit_assets.client_workspace_id', input.workspaceId)
    .eq('brand_kit_assets.kind', 'image')
    .in('source_type', ['instagram', 'instagram_post'])
    .order('source_timestamp', { ascending: false, nullsFirst: false })
    .order('slide_index', { ascending: true, nullsFirst: false })
    // Carousels give several slides each: read past the newest few posts.
    .limit(limit * 6)
  if (error) throw new Error(`font finder: could not read the brand's posts: ${error.message}`)
  const ownPosts: BrandPicture[] = []
  const seen = new Set<string>()
  const asset = (row: { brand_kit_assets?: unknown }) => (Array.isArray(row.brand_kit_assets) ? row.brand_kit_assets[0] : row.brand_kit_assets) as { storage_path?: string } | undefined
  for (const row of (posted ?? []) as Array<{ asset_id: string; source_timestamp: string | null; source_post_url: string | null; brand_kit_assets?: unknown }>) {
    const storagePath = asset(row)?.storage_path
    if (!storagePath || seen.has(row.asset_id)) continue
    seen.add(row.asset_id)
    ownPosts.push({ assetId: row.asset_id, storagePath, from: { kind: 'instagram', label: row.source_post_url ?? 'Instagram post', postedAt: row.source_timestamp } })
  }
  const pictures = onePostAtATime(ownPosts)
  if (pictures.length < limit) {
    const { data: items, error: itemsError } = await service
      .from('brand_kit_reference_set_items')
      .select('asset_id, brand_kit_reference_sets!inner(name, brand_kit_id, client_workspace_id), brand_kit_assets!inner(storage_path, kind)')
      .eq('brand_kit_reference_sets.brand_kit_id', input.brandKitId)
      .eq('brand_kit_reference_sets.client_workspace_id', input.workspaceId)
      // ENG-1893 — a look copied from someone else's post in chat is not the brand's own type.
      .neq('brand_kit_reference_sets.origin', ONE_OFF_SET_ORIGIN)
      .eq('brand_kit_assets.kind', 'image')
      .eq('enabled', true)
      .order('position')
      .limit(limit * 3)
    if (itemsError) throw new Error(`font finder: could not read the reference pictures: ${itemsError.message}`)
    for (const row of (items ?? []) as Array<{ asset_id: string; brand_kit_reference_sets?: unknown; brand_kit_assets?: unknown }>) {
      const storagePath = asset(row)?.storage_path
      if (!storagePath || seen.has(row.asset_id)) continue
      seen.add(row.asset_id)
      const set = (Array.isArray(row.brand_kit_reference_sets) ? row.brand_kit_reference_sets[0] : row.brand_kit_reference_sets) as { name?: string } | undefined
      pictures.push({ assetId: row.asset_id, storagePath, from: { kind: 'reference', label: set?.name ?? 'Reference picture', postedAt: null } })
    }
  }
  return pictures.slice(0, limit)
}

/**
 * The first slide of each post, newest first, then each post's next slide: samples from different
 * posts say more about the brand than three slides of one carousel.
 */
export function onePostAtATime(pictures: BrandPicture[]): BrandPicture[] {
  const posts = new Map<string, BrandPicture[]>()
  for (const picture of pictures) posts.set(picture.from.label, [...(posts.get(picture.from.label) ?? []), picture])
  const out: BrandPicture[] = []
  for (let round = 0; out.length < pictures.length; round++) {
    for (const slides of posts.values()) if (slides[round]) out.push(slides[round]!)
  }
  return out
}

const FIND_TEXT_SYSTEM = [
  'You find the typeset text on a social media picture made by a brand.',
  'Find the biggest headline line and one line of smaller body text, each set in a font by the brand.',
  'Skip logos, handwriting, text inside a photo (signs, screens, shirts), watermarks and app interface text.',
  'Reply as JSON: {"headline":{"text":"…","box_2d":[ymin,xmin,ymax,xmax]}|null,"body":{"text":"…","box_2d":[…]}|null}.',
  'Each box tightly holds that one line, coordinates 0-1000 of the whole picture. Use null when there is no such text.',
].join('\n')

const MATCH_SYSTEM = [
  'You match typefaces. Image 1 (Sample) is a crop of text from a social media post.',
  'Image 2 (Fonts) shows numbered boxes, each the same words set in a different font.',
  'Pick the 3 numbered fonts whose letter shapes look most like the Sample: compare serifs, stroke contrast, width, x-height and letters like a, g, R, G and t. Ignore colour, size and weight.',
  'Reply as JSON: {"top3":[n,n,n]}, best first.',
].join('\n')

const jpegBase64 = async (bytes: Buffer, size: number) =>
  (await sharp(bytes).resize(size, size, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer()).toString('base64')

/** One line of headline text and one of body text on a picture, with their boxes. */
export async function findTextOnPicture(
  png: Buffer,
  attribution?: CostAttribution,
): Promise<Partial<Record<FontRole, { text: string; box: FontBox }>>> {
  const completion = await callOpenRouterVisionWithFinishReason(
    FIND_TEXT_SYSTEM,
    [{ base64: await jpegBase64(png, 1024), mimeType: 'image/jpeg', label: 'Picture' }],
    'Find the headline line and a body text line.',
    { model: FONT_FINDER_MODEL, temperature: 0, maxTokens: 1500, timeout: 30_000, responseFormat: { type: 'json_object' }, tag: 'font-finder.find-text', attribution },
  )
  const reply = parseAIResponse<Record<string, unknown>>(completion.content) ?? {}
  const out: Partial<Record<FontRole, { text: string; box: FontBox }>> = {}
  for (const [key, role] of [['headline', 'heading'], ['body', 'body']] as const) {
    const entry = reply[key] as { text?: unknown; box_2d?: unknown } | null | undefined
    const text = typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : ''
    const raw = entry?.box_2d
    const box = Array.isArray(raw) && raw.length === 4 && raw.every((v) => typeof v === 'number') ? geminiBoxToNormalized(raw as number[]) : null
    if (text.length >= 3 && LATIN.test(text) && box) out[role] = { text, box }
  }
  return out
}

/** The words in `box`, a little padded, at most 900 px wide. */
export async function cropText(png: Buffer, box: FontBox): Promise<Buffer> {
  const meta = await sharp(png).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  const padX = box.width * 0.04
  const padY = box.height * 0.15
  const left = Math.max(0, Math.floor((box.x - padX) * W))
  const top = Math.max(0, Math.floor((box.y - padY) * H))
  const width = Math.max(1, Math.min(W - left, Math.ceil((box.width + 2 * padX) * W)))
  const height = Math.max(1, Math.min(H - top, Math.ceil((box.height + 2 * padY) * H)))
  return sharp(png).extract({ left, top, width, height }).resize({ width: 900, withoutEnlargement: true }).png().toBuffer()
}

/** The sample's first words, cut at a word boundary: one line on the sheet. */
export function sheetWords(text: string): string {
  if (text.length <= SAMPLE_WORDS_MAX_CHARS) return text
  const cut = text.slice(0, SAMPLE_WORDS_MAX_CHARS + 1)
  const space = cut.lastIndexOf(' ')
  return (space > 8 ? cut.slice(0, space) : cut.slice(0, SAMPLE_WORDS_MAX_CHARS)).trim()
}

const faceName = (face: SheetFace) => `font-finder ${face.kind} ${face.fontId}`
const toArrayBuffer = (bytes: Buffer) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer

/** Faces join the one shared satori list (its renders are not reentrant across font lists). */
function register(faces: SheetFace[]) {
  registerOverlayFonts(faces.map((face) => ({ name: faceName(face), data: toArrayBuffer(face.data), weight: face.weight })))
}

/** `words` set in one face, dark on white. Null when the face cannot draw them. */
export async function renderInFace(face: SheetFace, words: string, width: number, height: number, fontSize: number): Promise<Buffer | null> {
  try {
    return await renderTextBox(width, height, { lines: [words], fontSize, fontWeight: face.weight, color: '#111111', lineHeight: 1.2, fontFamily: faceName(face), background: { color: '#ffffff' } })
  } catch {
    return null
  }
}

const CELL_W = 500
const CELL_H = 144
const COLUMNS = 4

/** The numbered sheet: `words` in every face, 4 to a row, the number above each. Faces that cannot draw are left out. */
export async function renderSpecimenSheet(faces: SheetFace[], words: string): Promise<{ png: Buffer; order: SheetFace[] }> {
  register(faces)
  const order: SheetFace[] = []
  const cells: Array<{ input: Buffer; left: number; top: number }> = []
  for (const face of faces) {
    const text = await renderInFace(face, words, CELL_W - 20, CELL_H - 50, 40)
    if (!text) continue
    const n = order.push(face)
    const left = ((n - 1) % COLUMNS) * CELL_W
    const top = Math.floor((n - 1) / COLUMNS) * CELL_H
    const frame = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CELL_W}" height="${CELL_H}"><rect x="0.5" y="0.5" width="${CELL_W - 1}" height="${CELL_H - 1}" fill="none" stroke="#bbbbbb"/></svg>`)
    // The number in the house face: the server may have no system fonts for SVG text.
    const number = await renderTextBox(60, 34, { lines: [String(n)], fontSize: 26, fontWeight: 700, color: '#cc0000', lineHeight: 1.2 })
    cells.push({ input: frame, left, top }, { input: text, left: left + 10, top: top + 44 })
    if (number) cells.push({ input: number, left: left + 10, top: top + 6 })
  }
  const rows = Math.max(1, Math.ceil(order.length / COLUMNS))
  const png = await sharp({ create: { width: CELL_W * COLUMNS, height: CELL_H * rows, channels: 3, background: '#ffffff' } }).composite(cells).png().toBuffer()
  return { png, order }
}

/** The 3 sheet faces whose letters look most like the sample, best first. */
export async function rankFaces(crop: Buffer, sheet: { png: Buffer; order: SheetFace[] }, attribution?: CostAttribution): Promise<SheetFace[]> {
  const completion = await callOpenRouterVisionWithFinishReason(
    MATCH_SYSTEM,
    [
      { base64: await jpegBase64(crop, 1024), mimeType: 'image/jpeg', label: 'Sample' },
      { base64: await jpegBase64(sheet.png, 2048), mimeType: 'image/jpeg', label: 'Fonts' },
    ],
    'Which 3 numbered fonts match the Sample best?',
    { model: FONT_FINDER_MODEL, temperature: 0, maxTokens: 1500, timeout: 60_000, responseFormat: { type: 'json_object' }, tag: 'font-finder.match', attribution },
  )
  const picks = parseAIResponse<{ top3?: unknown }>(completion.content)?.top3
  if (!Array.isArray(picks)) return []
  const out: SheetFace[] = []
  for (const n of picks) {
    const face = typeof n === 'number' ? sheet.order[n - 1] : undefined
    if (face && !out.includes(face)) out.push(face)
  }
  return out.slice(0, 3)
}

/**
 * How consistently each face ranked across the samples: 3 points for first, 2 for second, 1 for
 * third, over 3 per sample. A face first on every sample scores 1.
 *
 * ENG-1778 — rankings arrive newest sample first, and the screen shows that sample. A brand can mix
 * styles (A47 News: a serif headline on its newest post, condensed capitals on two older ones), so
 * faces of the newest sample's kind (serif, sans, condensed) come first, scored on the samples of
 * that kind only; faces from the other samples follow, scored on all of them.
 */
export function combineRankings(rankings: SheetFace[][]): FontMatch[] {
  if (rankings.length === 0) return []
  const kind = rankings[0]?.[0]?.category
  const scored = (samples: SheetFace[][]) => {
    const points = new Map<SheetFace, number>()
    for (const ranked of samples) ranked.forEach((face, index) => points.set(face, (points.get(face) ?? 0) + (3 - index)))
    return [...points.entries()]
      .map(([face, score]) => ({ face, confidence: Number((score / (3 * samples.length)).toFixed(2)) }))
      .sort((a, b) => Number(b.face.category === kind) - Number(a.face.category === kind) || b.confidence - a.confidence || a.face.family.localeCompare(b.face.family))
  }
  const lead = scored(rankings.filter((ranked) => ranked[0]?.category === kind))
  const rest = scored(rankings).filter((match) => !lead.some((led) => led.face === match.face))
  return [...lead, ...rest]
    .slice(0, 3)
    .map((match) => ({ ...match, closeness: match.confidence >= 0.82 ? 'closest' : match.confidence >= 0.65 ? 'similar' : 'loose' }))
}

/**
 * A plain TrueType or OpenType file with no variation table: the only kind satori can parse. Read
 * from the file itself, since an upload's metadata may not say it is variable.
 */
export function isStaticSfnt(bytes: Buffer): boolean {
  if (bytes.length < 12) return false
  const version = bytes.readUInt32BE(0)
  if (version !== 0x00010000 && version !== 0x4f54544f && version !== 0x74727565) return false
  const tables = bytes.readUInt16BE(4)
  if (bytes.length < 12 + tables * 16) return false
  for (let index = 0; index < tables; index++) {
    if (bytes.toString('latin1', 12 + index * 16, 16 + index * 16) === 'fvar') return false
  }
  return true
}

type CatalogRow = { id: string; family_key: string; family_name: string; category: string; font_weight: number }

/** ENG-1778 — catalog faces with capitals only: never offered for body text. */
export const CAPITALS_ONLY_FAMILIES = new Set(['Bebas Neue'])
type Manifest = Record<string, { family: string; category: string; weights: number[] }>

/**
 * Every face a brand can pick, as static files the sheet can draw: one per catalog family (the
 * catalog row nearest the role's weight), plus the brand's own TTF/OTF uploads.
 */
export async function loadSheetFaces(service: SupabaseClient, input: { workspaceId: string; brandKitId: string; role: FontRole }): Promise<SheetFace[]> {
  const weight: 400 | 700 = input.role === 'heading' ? 700 : 400
  const manifest = JSON.parse(await readFile(path.join(CATALOG_STATIC_DIR, 'manifest.json'), 'utf8')) as Manifest
  const { data: catalog, error } = await service
    .from('system_font_catalog')
    .select('id, family_key, family_name, category, font_weight')
    .eq('status', 'active')
    .eq('font_style', 'normal')
    .order('family_key')
    .order('font_weight')
    .limit(1000)
  if (error) throw new Error(`font finder: could not read the font catalog: ${error.message}`)
  const faces: SheetFace[] = []
  const byFamily = new Map<string, CatalogRow[]>()
  for (const row of (catalog ?? []) as CatalogRow[]) byFamily.set(row.family_key, [...(byFamily.get(row.family_key) ?? []), row])
  for (const [familyKey, rows] of byFamily) {
    const files = manifest[familyKey]
    if (!files?.weights.length) continue
    if (input.role === 'body' && CAPITALS_ONLY_FAMILIES.has(rows[0]!.family_name)) continue
    const fileWeight = files.weights.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best)) as 400 | 700
    const row = rows.reduce((best, r) => (Math.abs(r.font_weight - weight) < Math.abs(best.font_weight - weight) ? r : best))
    faces.push({ fontId: row.id, kind: 'catalog', family: row.family_name, category: row.category, weight: fileWeight, data: await readFile(path.join(CATALOG_STATIC_DIR, `${familyKey}-${fileWeight}.ttf`)) })
  }
  const { data: uploads } = await service
    .from('brand_kit_fonts')
    .select('id, family_name, font_weight, storage_path, status, validation_metadata')
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('font_style', 'normal')
  // satori draws static TTF/OTF only. A variable face must never join the shared font list: satori
  // reads every listed face on every render, so one it cannot parse breaks all text rendering in
  // the process (carousel-satori-fonts.ts keeps them out for the same reason).
  const uploadRows = ((uploads ?? []) as Array<{ id: string; family_name: string; font_weight: number; storage_path: string; status: string; validation_metadata?: { variable?: unknown } | null }>)
    .filter((row) => row.status === 'active' && /\.(ttf|otf)$/i.test(row.storage_path) && row.validation_metadata?.variable !== true)
  const nearestUpload = new Map<string, (typeof uploadRows)[number]>()
  for (const row of uploadRows) {
    const best = nearestUpload.get(row.family_name)
    if (!best || Math.abs(row.font_weight - weight) < Math.abs(best.font_weight - weight)) nearestUpload.set(row.family_name, row)
  }
  for (const row of nearestUpload.values()) {
    const { data } = await service.storage.from('brand-fonts').download(row.storage_path)
    if (!data) continue
    const bytes = Buffer.from(await data.arrayBuffer())
    if (!isStaticSfnt(bytes)) continue
    faces.push({ fontId: row.id, kind: 'upload', family: row.family_name, category: 'upload', weight: row.font_weight >= 600 ? 700 : 400, data: bytes })
  }
  return faces
}

/** The whole run: read pictures, find text, match each role. Costs a few cents of vision, paid by A47. */
export async function findBrandFonts(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; attribution?: CostAttribution; onProgress?: (picturesRead: number) => Promise<void> | void },
): Promise<FontFinderResult> {
  const pictures = await loadBrandPictures(service, input)
  const samples: Record<FontRole, TextSample[]> = { heading: [], body: [] }
  let picturesRead = 0
  // Four at a time, in order, until each role has its samples.
  for (let start = 0; start < pictures.length; start += 4) {
    if (samples.heading.length >= MAX_SAMPLES && samples.body.length >= MAX_SAMPLES) break
    const batch = pictures.slice(start, start + 4)
    const found = await Promise.all(batch.map(async (picture) => {
      try {
        const { data } = await service.storage.from(BRAND_KIT_BUCKET).download(picture.storagePath)
        if (!data) return null
        const png = Buffer.from(await data.arrayBuffer())
        return { picture, png, text: await findTextOnPicture(png, input.attribution) }
      } catch (error) {
        console.warn('[font-finder] could not read a picture', { assetId: picture.assetId, error: error instanceof Error ? error.message : String(error) })
        return null
      }
    }))
    for (const result of found) {
      if (!result) continue
      picturesRead += 1
      for (const role of ['heading', 'body'] as const) {
        const line = result.text[role]
        if (line && samples[role].length < MAX_SAMPLES) samples[role].push({ role, picture: result.picture, text: line.text, box: line.box, crop: await cropText(result.png, line.box) })
      }
    }
    await input.onProgress?.(picturesRead)
  }
  const roles: Record<FontRole, RoleSuggestion | null> = { heading: null, body: null }
  for (const role of ['heading', 'body'] as const) {
    if (samples[role].length === 0) continue
    const faces = await loadSheetFaces(service, { ...input, role })
    const rankings: SheetFace[][] = []
    // One at a time: satori renders with the shared font list are not reentrant.
    for (const sample of samples[role]) {
      const sheet = await renderSpecimenSheet(faces, sheetWords(sample.text))
      if (sheet.order.length < 3) continue
      try {
        const ranked = await rankFaces(sample.crop, sheet, input.attribution)
        if (ranked.length) rankings.push(ranked)
      } catch (error) {
        console.warn('[font-finder] a match look failed', { role, error: error instanceof Error ? error.message : String(error) })
      }
    }
    const matches = combineRankings(rankings)
    if (matches.length) roles[role] = { samples: samples[role], matches }
  }
  return { picturesRead, roles }
}
