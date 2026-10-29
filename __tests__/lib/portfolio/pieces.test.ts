/**
 * ENG-1783 — the showcase's small helpers: links to the public files, the wall label line, names
 * for shared links, which piece greets visitors, and which uploads a staff member may finish.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { formatLength, pieceLabel, portfolioFileUrl, slugify, startIndex, toPieceView, type PortfolioPieceRow } from '@/lib/portfolio/pieces'
import { longSideFilter, parseIncomingPiecePath, piecePaths, portfolioUploadType } from '@/lib/portfolio/media'

const USER = '11111111-1111-4111-8111-111111111111'
const UPLOAD = '22222222-2222-4222-8222-222222222222'

describe('portfolio pieces', () => {
  it('links to the public portfolio bucket', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co/')
    expect(portfolioFileUrl('pieces/x/full.mp4')).toBe('https://abc.supabase.co/storage/v1/object/public/portfolio/pieces/x/full.mp4')
    vi.unstubAllEnvs()
  })

  it('writes the wall label as kind of work and length', () => {
    expect(formatLength(45.4)).toBe('0:45')
    expect(formatLength(149.46)).toBe('2:29')
    expect(formatLength(null)).toBe('')
    expect(pieceLabel({ workType: 'Brand film', durationSeconds: 45 })).toBe('Brand film · 0:45')
    expect(pieceLabel({ workType: '', durationSeconds: null })).toBe('')
  })

  it('makes a link-safe name from any title', () => {
    expect(slugify('Evenings at the Estate')).toBe('evenings-at-the-estate')
    expect(slugify('  Café — “Déjà vu”! ')).toBe('cafe-deja-vu')
    expect(slugify('عيد مبارك')).toBe('piece')
    expect(slugify('a'.repeat(90)).length).toBeLessThanOrEqual(60)
  })

  it('opens the wall on the star piece, or the first', () => {
    expect(startIndex([{ isStar: false }, { isStar: true }])).toBe(1)
    expect(startIndex([{ isStar: false }, { isStar: false }])).toBe(0)
  })

  it('reads a numeric length that the database sends as text', () => {
    const row = { duration_seconds: '20.25', loop_path: null, media_path: 'a', poster_path: 'b' } as unknown as PortfolioPieceRow
    expect(toPieceView(row).durationSeconds).toBe(20.25)
    expect(toPieceView(row).loopUrl).toBeNull()
  })
})

describe('portfolio uploads', () => {
  it('takes videos and pictures only', () => {
    expect(portfolioUploadType('video/quicktime')).toEqual({ kind: 'video', ext: 'mov' })
    expect(portfolioUploadType('image/png')).toEqual({ kind: 'image', ext: 'png' })
    expect(portfolioUploadType('application/pdf')).toBeNull()
    expect(portfolioUploadType(undefined)).toBeNull()
  })

  it('lets a staff member finish only their own upload', () => {
    expect(parseIncomingPiecePath(`incoming/${USER}/${UPLOAD}.mov`, USER)).toEqual({ path: `incoming/${USER}/${UPLOAD}.mov`, id: UPLOAD, kind: 'video' })
    expect(parseIncomingPiecePath(`incoming/${USER}/${UPLOAD}.webp`, USER)?.kind).toBe('image')
    expect(parseIncomingPiecePath(`incoming/${UPLOAD}/${UPLOAD}.mp4`, USER)).toBeNull()
    expect(parseIncomingPiecePath(`pieces/${UPLOAD}/full.mp4`, USER)).toBeNull()
    expect(parseIncomingPiecePath(`incoming/${USER}/../${UPLOAD}.mp4`, USER)).toBeNull()
  })

  it('keeps a piece’s files together under its id', () => {
    expect(piecePaths(UPLOAD, 'video')).toEqual({ media: `pieces/${UPLOAD}/full.mp4`, loop: `pieces/${UPLOAD}/loop.mp4`, poster: `pieces/${UPLOAD}/poster.jpg` })
    expect(piecePaths(UPLOAD, 'image').loop).toBeNull()
  })

  it('shrinks the long side only, never enlarging', () => {
    expect(longSideFilter(1920, null)).toContain("min(1920,iw)")
    expect(longSideFilter(1920, null)).toContain("min(1920,ih)")
  })
})
