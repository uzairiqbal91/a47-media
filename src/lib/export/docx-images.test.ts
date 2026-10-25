import { describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'

import {
  articleImageUrls,
  buildArticleDocumentChildren,
  loadArticleImages,
  scaleToColumn,
  sniffImageType,
  type ArticleImageMap,
} from './docx'

/**
 * Pictures in the .docx export.
 *
 * The bug this suite pins: a downloaded article carried NEITHER its hero (never handed to the
 * builder — it lives on the output row, not in the markdown) NOR its in-body illustrations (a
 * deliberate v1 stub turned them into text). The strongest assertion is again on the packed
 * artifact: a real `w:drawing` in document.xml with a matching image part in the zip is what Word
 * renders; anything short of that is a placeholder wearing an image's name.
 */

/** Smallest valid PNG: 1×1, transparent. Real bytes, so the magic-number sniff is exercised. */
const PNG_1X1 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

function pngImage(width = 800, height = 400) {
  const scaled = scaleToColumn(width, height)
  return {
    type: 'png' as const,
    data: PNG_1X1.buffer.slice(0) as ArrayBuffer,
    ...scaled,
  }
}

async function packAndUnzip(
  markdown: string,
  title?: string,
  options: { images?: ArticleImageMap; heroImageUrl?: string } = {},
) {
  const docx = await import('docx')
  const children = buildArticleDocumentChildren(markdown, docx, title, options)
  const doc = new docx.Document({ sections: [{ children }] })
  const buf = await docx.Packer.toBuffer(doc)
  const zip = await JSZip.loadAsync(buf)
  const documentXml = await zip.file('word/document.xml')!.async('string')
  // `zip.files` lists the `word/media/` DIRECTORY entry too; count only real parts.
  const mediaFiles = Object.values(zip.files)
    .filter((f) => !f.dir && f.name.startsWith('word/media/'))
    .map((f) => f.name)
  return { documentXml, mediaFiles }
}

describe('sniffImageType', () => {
  it('reads the format from the bytes, not a caller-supplied mime', () => {
    expect(sniffImageType(PNG_1X1)).toBe('png')
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg')
    expect(sniffImageType(Uint8Array.from([0x47, 0x49, 0x46, 0x38]))).toBe('gif')
    expect(sniffImageType(Uint8Array.from([0x42, 0x4d, 0x00, 0x00]))).toBe('bmp')
  })

  it('rejects formats Word has no ImageRun type for, rather than mislabelling them', () => {
    // WEBP — 'RIFF' header. Embedding it as png produces a file Word refuses to open, so the only
    // safe answer is "not an image I can place", which routes to the alt-text stand-in.
    expect(sniffImageType(Uint8Array.from([0x52, 0x49, 0x46, 0x46]))).toBeNull()
    expect(sniffImageType(Uint8Array.from([0x3c, 0x73, 0x76, 0x67]))).toBeNull() // '<svg'
    expect(sniffImageType(Uint8Array.from([0x89]))).toBeNull() // truncated
  })
})

describe('scaleToColumn', () => {
  it('shrinks a wide image into the text column and keeps its aspect ratio', () => {
    expect(scaleToColumn(1600, 900)).toEqual({ width: 600, height: 338 })
  })

  it('leaves an image narrower than the column at its intrinsic size', () => {
    expect(scaleToColumn(320, 240)).toEqual({ width: 320, height: 240 })
  })

  it('falls back to a 16:9 box when the intrinsic size could not be measured', () => {
    // `measure` returns 0×0 when neither createImageBitmap nor Image is available. A zero-sized
    // ImageRun renders as an invisible frame, which reads as "the image is missing" — the same
    // failure this whole change exists to remove.
    expect(scaleToColumn(0, 0)).toEqual({ width: 600, height: 338 })
  })
})

describe('articleImageUrls', () => {
  it('finds body images, including inside lists and tables', () => {
    const markdown = [
      'Intro ![alpha](https://cdn.example/a.png) text.',
      '',
      '- item ![beta](https://cdn.example/b.png)',
      '',
      '| h |',
      '| - |',
      '| ![gamma](https://cdn.example/c.png) |',
    ].join('\n')
    expect(articleImageUrls(markdown)).toEqual([
      'https://cdn.example/a.png',
      'https://cdn.example/b.png',
      'https://cdn.example/c.png',
    ])
  })

  it('returns nothing for an article with no pictures', () => {
    expect(articleImageUrls('Just **words** and a [link](https://x.example).')).toEqual([])
  })
})

describe('loadArticleImages', () => {
  it('omits a URL that fails rather than failing the whole export', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('bad.png')) return { ok: false, status: 404 } as unknown as Response
      if (url.endsWith('boom.png')) throw new Error('CORS')
      return {
        ok: true,
        arrayBuffer: async () => PNG_1X1.buffer.slice(0),
      } as unknown as Response
    }) as unknown as typeof fetch

    const images = await loadArticleImages(
      ['https://cdn.example/ok.png', 'https://cdn.example/bad.png', 'https://cdn.example/boom.png'],
      fetchImpl,
    )
    expect([...images.keys()]).toEqual(['https://cdn.example/ok.png'])
  })

  it('ENG-588 (2): fetches a stored A47 / hero-images picture through the checked server download', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      const hero = 'https://proj.supabase.co/storage/v1/object/public/hero-images/run-1/hero.png'
      const web = 'https://cdn.example/ok.png'
      const called: string[] = []
      const fetchImpl = (async (url: string) => {
        called.push(url)
        return { ok: true, arrayBuffer: async () => PNG_1X1.buffer.slice(0) } as unknown as Response
      }) as unknown as typeof fetch
      const images = await loadArticleImages([hero, web], fetchImpl)
      expect(called.sort()).toEqual([`/api/media/download?url=${encodeURIComponent(hero)}&filename=picture`, web].sort())
      // Keyed by the link in the article, so the builder still finds each picture.
      expect([...images.keys()].sort()).toEqual([hero, web].sort())
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ignores non-http sources', async () => {
    const called: string[] = []
    const fetchImpl = (async (url: string) => {
      called.push(url)
      return { ok: true, arrayBuffer: async () => PNG_1X1.buffer.slice(0) } as unknown as Response
    }) as unknown as typeof fetch
    await loadArticleImages(['data:image/png;base64,AAAA', 'file:///etc/passwd'], fetchImpl)
    expect(called).toEqual([])
  })
})

describe('buildArticleDocumentChildren — pictures', () => {
  it('embeds a body image as a real drawing with its bytes in the package', async () => {
    const url = 'https://cdn.example/body-1.png'
    const { documentXml, mediaFiles } = await packAndUnzip(
      `Before.\n\n![](${url})\n\nAfter.`,
      undefined,
      { images: new Map([[url, pngImage()]]) },
    )
    expect(documentXml).toContain('<w:drawing>')
    expect(mediaFiles).toHaveLength(1)
    // And the placeholder it replaces is gone.
    expect(documentXml).not.toContain('[Image')
  })

  it('places the hero above the body and below the title', async () => {
    const hero = 'https://cdn.example/hero-v1.png'
    const { documentXml, mediaFiles } = await packAndUnzip('Body text here.', 'A Headline', {
      images: new Map([[hero, pngImage()]]),
      heroImageUrl: hero,
    })
    expect(mediaFiles).toHaveLength(1)
    const titleAt = documentXml.indexOf('A Headline')
    const drawingAt = documentXml.indexOf('<w:drawing>')
    const bodyAt = documentXml.indexOf('Body text here.')
    expect(titleAt).toBeGreaterThan(-1)
    expect(titleAt).toBeLessThan(drawingAt)
    expect(drawingAt).toBeLessThan(bodyAt)
  })

  it('does NOT emit a hero the caller never handed in — the regression that lost every hero', async () => {
    // The hero is not in the markdown, so a builder given only the body cannot find it. This is the
    // exact shape of the original bug: nothing throws, nothing warns, the picture is simply absent.
    const { documentXml, mediaFiles } = await packAndUnzip('Body text here.', 'A Headline')
    expect(mediaFiles).toHaveLength(0)
    expect(documentXml).not.toContain('<w:drawing>')
  })

  it('falls back to ALT TEXT, never the URL, when the bytes could not be fetched', async () => {
    const url = 'https://cdn.example/unreachable.png'
    const { documentXml, mediaFiles } = await packAndUnzip(`![A trading floor](${url})`)
    expect(mediaFiles).toHaveLength(0)
    expect(documentXml).toContain('[Image: A trading floor]')
    expect(documentXml).not.toContain('cdn.example')
  })

  it('prints a bare marker for an unfetchable image with EMPTY alt, not a Supabase URL', async () => {
    // The body-image pass writes `![](url)` with no alt at all, so this is the common case — and
    // href-as-label put a 120-character storage URL in the middle of a client's document.
    const url = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/hero-images/x/body-1.png'
    const { documentXml } = await packAndUnzip(`![](${url})`)
    expect(documentXml).toContain('[Image]')
    expect(documentXml).not.toContain('supabase.co')
  })

  it('carries alt text onto the embedded drawing for accessibility', async () => {
    const url = 'https://cdn.example/body-1.png'
    const { documentXml } = await packAndUnzip(`![A trading floor](${url})`, undefined, {
      images: new Map([[url, pngImage()]]),
    })
    expect(documentXml).toContain('A trading floor')
  })
})
