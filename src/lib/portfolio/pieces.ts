/**
 * ENG-1783 — the public portfolio at a47media.com/showcase. Called "portfolio" in code, because
 * "showcase" already names the in-app Home inspiration queue (showcase_intake).
 *
 * Client-safe: types, file links and small helpers. Reading and writing rows is server-only
 * (store.ts), and so is turning an upload into the files the page plays (media.ts).
 */

export const PORTFOLIO_BUCKET = 'portfolio'

export const PORTFOLIO_LIMITS = { title: 120, description: 600, workType: 40 } as const

/** Kinds of work the staff form suggests. Free text is allowed: these are only the common ones. */
export const WORK_TYPE_SUGGESTIONS = [
  'Brand film',
  'Product ad',
  'Social ad',
  'Animation',
  'Jingle',
  'Launch film',
  'Fashion film',
  'Real estate film',
  'Seasonal greeting',
] as const

export interface PortfolioPieceRow {
  id: string
  slug: string
  title: string
  description: string
  work_type: string
  kind: 'video' | 'image'
  media_path: string
  loop_path: string | null
  poster_path: string
  width: number
  height: number
  duration_seconds: number | string | null
  position: number
  is_visible: boolean
  is_star: boolean
  created_at: string
  /** The Creative Suite showcase video this piece was copied from, and the exact file (ENG-1783 round 2). */
  source_intake_id?: string | null
  source_video_url?: string | null
}

/** A Creative Suite copy's standing on Showcase review; null for a staff upload. */
export type SuiteStatus = 'approved' | 'not_approved' | 'unknown' | null

/** What the page and the staff list need: file paths turned into links. */
export interface PortfolioPieceView {
  id: string
  slug: string
  title: string
  description: string
  workType: string
  kind: 'video' | 'image'
  mediaUrl: string
  loopUrl: string | null
  posterUrl: string
  width: number
  height: number
  durationSeconds: number | null
  isVisible: boolean
  isStar: boolean
  /** Copied from the Creative Suite showcase (null: a staff upload). Shown only while 'approved'. */
  suiteStatus: SuiteStatus
}

export function portfolioFileUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return `${base}/storage/v1/object/public/${PORTFOLIO_BUCKET}/${encoded}`
}

export function toPieceView(row: PortfolioPieceRow, suiteStatus: SuiteStatus = null): PortfolioPieceView {
  const duration = row.duration_seconds === null ? null : Number(row.duration_seconds)
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    workType: row.work_type,
    kind: row.kind,
    mediaUrl: portfolioFileUrl(row.media_path),
    loopUrl: row.loop_path ? portfolioFileUrl(row.loop_path) : null,
    posterUrl: portfolioFileUrl(row.poster_path),
    width: row.width,
    height: row.height,
    durationSeconds: duration !== null && Number.isFinite(duration) ? duration : null,
    isVisible: row.is_visible,
    isStar: row.is_star,
    suiteStatus,
  }
}

/** "0:45", "2:29". Nothing for a picture or an unknown length. */
export function formatLength(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return ''
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** "Brand film · 0:45", the wall label's one line. */
export function pieceLabel(piece: Pick<PortfolioPieceView, 'workType' | 'durationSeconds'>): string {
  return [piece.workType, formatLength(piece.durationSeconds)].filter(Boolean).join(' · ')
}

/** A link-safe name from a title: "Evenings at the Estate" → "evenings-at-the-estate". */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return slug || 'piece'
}

/** The piece the wall opens on: the star piece, or the first one. */
export function startIndex(pieces: Pick<PortfolioPieceView, 'isStar'>[]): number {
  const star = pieces.findIndex((p) => p.isStar)
  return star === -1 ? 0 : star
}
