// @vitest-environment node
/**
 * ENG-978 — an attached report is read once, at upload: sniffed on its bytes, capped, text only.
 * Real files (a two-page PDF written here, a .docx made by the `docx` package), real parsers.
 */
import { describe, expect, it } from 'vitest'
import { Document, Packer, Paragraph } from 'docx'
import JSZip from 'jszip'

import { readUploadedDocument, sniffDocument, unwrapPdfLines } from '../chat-document-extract'
import { inventedFigures, buildNumberPool } from '@/lib/content/source-numbers'

/** A minimal, valid PDF: one Helvetica text line per page, with a correct xref table. */
function pdfWith(pages: string[]): Buffer {
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
    objects[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`
    objects[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(out)
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function docxWith(paragraphs: string[]): Promise<Buffer> {
  const doc = new Document({ sections: [{ children: paragraphs.map((text) => new Paragraph(text)) }] })
  return Buffer.from(await Packer.toBuffer(doc))
}

describe('sniffDocument — the bytes decide', () => {
  it('knows a PDF and a .docx by their bytes', async () => {
    expect(sniffDocument(pdfWith(['Hello']))).toBe('pdf')
    expect(sniffDocument(await docxWith(['Hello']))).toBe('docx')
  })

  it('refuses a zip that is not a Word document, and anything else', async () => {
    const zip = new JSZip()
    zip.file('notes.txt', 'hello')
    expect(sniffDocument(Buffer.from(await zip.generateAsync({ type: 'nodebuffer' })))).toBeNull()
    expect(sniffDocument(Buffer.from('just some text, not a document'))).toBeNull()
    expect(sniffDocument(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBeNull()
  })
})

describe('readUploadedDocument', () => {
  it('reads a PDF page by page, with its figures', async () => {
    const read = await readUploadedDocument(
      pdfWith(['Revenue grew 42% to $3.1 billion in 2025.', 'Headcount reached 1,250 across 9 offices.']),
      'Annual report.pdf',
    )
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.document).toMatchObject({ v: 1, name: 'Annual report.pdf', kind: 'pdf', total_pages: 2, pages_read: 2, truncated: false })
    expect(read.document.sections).toEqual([
      { label: 'page 1', text: 'Revenue grew 42% to $3.1 billion in 2025.' },
      { label: 'page 2', text: 'Headcount reached 1,250 across 9 offices.' },
    ])
  })

  it('reads the first 50 pages of a longer PDF and says it stopped short', async () => {
    const pages = Array.from({ length: 53 }, (_, i) => `Page ${i + 1} says ${i + 1} things.`)
    const read = await readUploadedDocument(pdfWith(pages), 'long.pdf')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.document.total_pages).toBe(53)
    expect(read.document.pages_read).toBe(50)
    expect(read.document.truncated).toBe(true)
    expect(read.document.sections).toHaveLength(50)
  })

  it('refuses a PDF with no text (a scan) in a sentence', async () => {
    const read = await readUploadedDocument(pdfWith(['']), 'scan.pdf')
    expect(read).toEqual({ ok: false, error: expect.stringContaining('looks like a scanned document') })
  })

  it('reads a Word document into sections', async () => {
    const read = await readUploadedDocument(
      await docxWith(['Social Growth Report', 'Followers rose 18% to 24,000 in Q3.', 'Engagement held at 4.2%.']),
      'Growth.docx',
    )
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.document).toMatchObject({ kind: 'docx', total_pages: null, truncated: false })
    expect(read.document.sections).toHaveLength(1)
    expect(read.document.sections[0].text).toBe('Social Growth Report\nFollowers rose 18% to 24,000 in Q3.\nEngagement held at 4.2%.')
  })

  it('refuses a Word file that carries macros', async () => {
    const zip = await JSZip.loadAsync(await docxWith(['Hello']))
    zip.file('word/vbaProject.bin', Buffer.from('macro'))
    const read = await readUploadedDocument(Buffer.from(await zip.generateAsync({ type: 'nodebuffer' })), 'macro.docx')
    expect(read).toEqual({ ok: false, error: expect.stringContaining('contains macros') })
  })

  it('refuses a Word file that would unzip past the cap, before unzipping it', async () => {
    const zip = await JSZip.loadAsync(await docxWith(['Hello']))
    zip.file('word/media/huge.bin', Buffer.alloc(61 * 1024 * 1024), { compression: 'DEFLATE' })
    const read = await readUploadedDocument(Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), 'bomb.docx')
    expect(read).toEqual({ ok: false, error: expect.stringContaining('too large to read once unpacked') })
  })

  it('a zip that lies about its sizes is still refused: the inflate is measured, not the claim', async () => {
    const honest = Buffer.from(await (await JSZip.loadAsync(await docxWith(['Hello'])))
      .file('word/media/huge.bin', Buffer.alloc(61 * 1024 * 1024), { compression: 'DEFLATE' })
      .generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    // Rewrite every central-directory "uncompressed size" to 1 byte.
    for (let at = honest.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at >= 0; at = honest.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
      honest.writeUInt32LE(1, at + 24)
    }
    const read = await readUploadedDocument(honest, 'liar.docx')
    expect(read).toEqual({ ok: false, error: expect.stringContaining('too large to read once unpacked') })
  })

  it('drops control characters and never cuts an emoji in half', async () => {
    // 5,999 letters then an emoji: a 6,000-unit cut would land between its two halves.
    const paragraph = `${'a'.repeat(5_999)}😀 growth\u0000 rose 18%`
    const read = await readUploadedDocument(await docxWith([paragraph]), 'emoji.docx')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const all = read.document.sections.map((section) => section.text).join('')
    expect(all).not.toContain('\u0000')
    expect(all).toContain('😀 growth rose 18%')
    for (const section of read.document.sections) {
      expect(section.text.length).toBeLessThanOrEqual(6_000)
      expect(/[\ud800-\udbff]$/.test(section.text)).toBe(false)
      expect(/^[\udc00-\udfff]/.test(section.text)).toBe(false)
    }
  })

  it('refuses what is not a PDF or .docx, naming the file and what to do', async () => {
    const read = await readUploadedDocument(Buffer.from('<html>not a report</html>'), 'report.pdf')
    expect(read).toEqual({ ok: false, error: expect.stringContaining('"report.pdf" isn\'t a PDF or a Word (.docx) file') })
  })
})

describe('unwrapPdfLines — a printed line is not a sentence', () => {
  // The Census release the ENG-978 staging proof attached, as pdf.js returns it (hard-wrapped).
  const WRAPPED = 'Advance Estimates of U.S. Retail and Food Services\n'
    + 'Advance estimates of U.S. retail and food services sales for August 2026, adjusted for seasonal variation\n'
    + 'and holiday and trading-day differences, but not for price changes, were $773.9 billion, up 1.2 percent\n'
    + '(±0.4 percent) from the previous month, and up 6.0 percent (±0.5 percent) from August 2025.\n'
    + 'ADVANCE MONTHLY SALES\n'
    + 'August 2026 $773.9 billion 1.2%'

  it('joins wrapped lines and keeps headings and table rows apart', () => {
    expect(unwrapPdfLines(WRAPPED)).toBe('Advance Estimates of U.S. Retail and Food Services\n'
      + 'Advance estimates of U.S. retail and food services sales for August 2026, adjusted for seasonal variation '
      + 'and holiday and trading-day differences, but not for price changes, were $773.9 billion, up 1.2 percent '
      + '(±0.4 percent) from the previous month, and up 6.0 percent (±0.5 percent) from August 2025.\n'
      + 'ADVANCE MONTHLY SALES\n'
      + 'August 2026 $773.9 billion 1.2%')
  })

  it('a figure that starts a line joins the sentence before it; paragraphs and table rows stay apart', () => {
    expect(unwrapPdfLines('Sales were $773.9 billion, up\n1.2 percent from July.')).toBe('Sales were $773.9 billion, up 1.2 percent from July.')
    expect(unwrapPdfLines('retail sales for\nAugust rose.')).toBe('retail sales for\nAugust rose.')
    expect(unwrapPdfLines('The first paragraph ends here,\n\nand a new one starts.')).toBe('The first paragraph ends here,\n\nand a new one starts.')
    expect(unwrapPdfLines('August 2026 $773.9 billion 1.2%\nJuly 2026 $764.5 billion')).toBe('August 2026 $773.9 billion 1.2%\nJuly 2026 $764.5 billion')
    expect(unwrapPdfLines('holiday and trading-\nday differences')).toBe('holiday and trading-day differences')
  })

  it('the deck the proof made from that report passes the number check, joined or as printed', () => {
    // The slides staging wrote (content output 6a5e08c8), which were held for "1.2 / 6.0 / 0.5 percent".
    // Since the ENG-987 fix-up a line with figures and no words of its own takes its neighbours' words,
    // so the printed lines pass too: the word-less rows borrow "ADVANCE MONTHLY SALES" and the line above.
    const slides = [
      { headline: 'Up 1.2 percent', body: 'Advance estimates of U.S. retail and food services sales for August 2026 were up 1.2 percent (±0.4 percent) from the previous month.' },
      { headline: 'Up 6.0 percent', body: 'Advance estimates of U.S. retail and food services sales for August 2026 were up 6.0 percent (±0.5 percent) from August 2025.' },
    ]
    const copy = { slides: slides.map((content, position) => ({ position: position + 1, content })), caption: '' }
    const years = [2025, 2026, 2027]
    const before = inventedFigures(copy, buildNumberPool({ sources: [], operatorTexts: [WRAPPED] }), years)
    const after = inventedFigures(copy, buildNumberPool({ sources: [], operatorTexts: [unwrapPdfLines(WRAPPED)] }), years)
    expect(before).toEqual([])
    expect(after).toEqual([])
  })
})
