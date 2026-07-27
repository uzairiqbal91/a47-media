/**
 * ENG-179 U4 — every graphic carries a caption, and it lives BESIDE the format sentinel.
 *
 * A graphic had no text at all: `content_outputs.content` is the literal string
 * `'INFOGRAPHIC_FORMAT'`, so there was nothing to post next to the picture. The caption now rides
 * the `infographic_image` jsonb — never `content`, which `gate.ts` reads to classify the row and
 * `resolveArticleBody` refuses so the edit-text path cannot overwrite a graphic's format signal
 * with prose (KD5).
 */
import { describe, it, expect } from 'vitest'
import {
  resolveGraphicCaption,
  buildQueuedInfographicMetadata,
  attachRenderedInfographic,
  GRAPHIC_CAPTION_MAX_CHARS,
} from '@/lib/content/infographic-image'
import { resolveArticleBody } from '@/lib/content/article-body'

const SECTIONS = [
  { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
  { section_name: 'Why', headline: 'Congestion', body_text: 'Berth time doubled.' },
]

describe('resolveGraphicCaption', () => {
  it('prefers the caption the copy pass produced in the same structured response (KTD5)', () => {
    const caption = resolveGraphicCaption({
      graphic_structure: { caption: 'Gulf ports repriced the route. #shipping', slides_or_sections: SECTIONS },
    })
    expect(caption).toBe('Gulf ports repriced the route. #shipping')
  })

  it('clamps to the platform budget rather than storing an unbounded string', () => {
    const caption = resolveGraphicCaption({
      graphic_structure: { caption: 'x'.repeat(GRAPHIC_CAPTION_MAX_CHARS + 500), slides_or_sections: SECTIONS },
    })
    expect(caption).toHaveLength(GRAPHIC_CAPTION_MAX_CHARS)
  })

  it('composes one from the copy the graphic already carries when the model omits the field', () => {
    const caption = resolveGraphicCaption({ graphic_structure: { slides_or_sections: SECTIONS } })
    // Composed from copy that already exists — never a new claim invented for the caption, which
    // would be un-sourced text riding a piece the publish gate treats as verified.
    expect(caption).toContain('Fees jump 40%')
    expect(caption).toContain('Effective next quarter.')
  })

  it('falls back to the article title when the structure has only a bare section', () => {
    const caption = resolveGraphicCaption(
      { graphic_structure: { slides_or_sections: [{ body_text: 'Effective next quarter.' }] } },
      { title: 'Port fees reshape Gulf shipping' },
    )
    expect(caption).toContain('Port fees reshape Gulf shipping')
  })

  it('returns null — not a broken string — when there is no copy at all', () => {
    expect(resolveGraphicCaption(null)).toBeNull()
    expect(resolveGraphicCaption({})).toBeNull()
    expect(resolveGraphicCaption({ graphic_structure: { slides_or_sections: [] } })).toBeNull()
  })
})

describe('the caption never displaces the format sentinel (KD5)', () => {
  it("resolveArticleBody still refuses the graphic's content, so the edit-text path cannot touch it", () => {
    // The row's `content` is the sentinel regardless of the caption — the caption is on a different
    // column entirely, which is the whole point.
    expect(resolveArticleBody('INFOGRAPHIC_FORMAT')).toBeNull()
  })

  it('the queued jsonb carries the caption and NO image', () => {
    const meta = buildQueuedInfographicMetadata({
      newsId: 'news-1',
      artifactId: 'artifact-1',
      caption: 'A caption',
    })
    expect(meta.caption).toBe('A caption')
    expect(meta.image_url).toBeUndefined()
    expect(meta.status).toBe('pending')
  })

  it('attaching the render KEEPS the caption written minutes earlier', () => {
    const queued = buildQueuedInfographicMetadata({
      newsId: 'news-1',
      artifactId: 'artifact-1',
      caption: 'A caption',
    })
    const attached = attachRenderedInfographic(
      queued,
      {
        ok: true,
        imageUrl: 'https://cdn.example/v1.png',
        storagePath: 'run/v1.png',
        model: 'gpt-image-2',
        refTier: 'uploaded',
        promptUsed: 'p',
        mimeType: 'image/png',
      },
      { newsId: 'news-1', artifactId: 'artifact-1' },
    )
    // A wholesale overwrite with the completed-render builder would silently delete the caption —
    // "a caption is written but never shown", one step worse.
    expect(attached.caption).toBe('A caption')
    expect(attached.image_url).toBe('https://cdn.example/v1.png')
    expect(attached.status).toBe('completed')
  })

  it('a LEGACY graphic (no caption, image already present) survives the merge unchanged', () => {
    const legacy = {
      news_id: 'news-1',
      artifact_id: 'a',
      image_url: 'https://cdn.example/old.png',
      mime_type: 'image/png',
    }
    const attached = attachRenderedInfographic(
      legacy,
      {
        ok: true,
        imageUrl: 'https://cdn.example/new.png',
        storagePath: 'run/v2.png',
        model: 'gpt-image-2',
        refTier: 'none',
        promptUsed: 'p',
        mimeType: 'image/png',
      },
      { newsId: 'news-1', artifactId: 'a' },
    )
    expect(attached.caption).toBeNull()
    expect(attached.image_url).toBe('https://cdn.example/new.png')
  })
})
