// @vitest-environment node
/**
 * ENG-1524 — the knowledge shelf reads files with larger caps than the chat, and reads slide decks.
 * The chat's own caps are unchanged (its suite, `chat-document-extract.test.ts`, still pins them).
 */
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'

import { isSlideDeck, readSlideDeck, readUploadedDocument, sniffDocument } from '../chat-document-extract'
import { SHELF_DOCUMENT_LIMITS } from '@/lib/knowledge/knowledge-shelf'
import { CHAT_DOCUMENT_MAX_PAGES } from '@/lib/agent/chat-attachments'

function pdfWith(pages: string[]): Buffer {
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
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

const slideXml = (paragraphs: string[][]) =>
  `<?xml version="1.0"?><p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree>${paragraphs
    .map((runs) => `<a:p>${runs.map((run) => `<a:r><a:rPr lang="en-US"/><a:t>${run}</a:t></a:r>`).join('')}</a:p>`)
    .join('')}</p:spTree></p:cSld></p:sld>`

async function deckWith(slides: Record<number, string[][]>, extra: Record<string, string> = {}): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="p"/>')
  for (const [n, paragraphs] of Object.entries(slides)) zip.file(`ppt/slides/slide${n}.xml`, slideXml(paragraphs))
  for (const [name, body] of Object.entries(extra)) zip.file(name, body)
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}

describe('readSlideDeck', () => {
  it('reads every slide in number order, a paragraph per line, with entities decoded', async () => {
    const deck = await deckWith({
      10: [['Ten']],
      2: [['Our ', 'mission'], ['Fees &amp; charges &lt;1%']],
      1: [['Pitch deck']],
    })
    expect(isSlideDeck(deck)).toBe(true)
    // The chat never takes a deck: its sniff still says "not a document".
    expect(sniffDocument(deck)).toBeNull()
    const read = readSlideDeck(deck, 'Pitch.pptx', SHELF_DOCUMENT_LIMITS)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.document.kind).toBe('pptx')
    expect(read.document.total_pages).toBe(3)
    expect(read.document.sections).toEqual([
      { label: 'slide 1', text: 'Pitch deck' },
      { label: 'slide 2', text: 'Our mission\nFees & charges <1%' },
      { label: 'slide 10', text: 'Ten' },
    ])
  })

  it('refuses a deck carrying macros, and one with no words', async () => {
    const macro = await deckWith({ 1: [['Hi']] }, { 'ppt/vbaProject.bin': 'macro' })
    expect(readSlideDeck(macro, 'm.pptm', SHELF_DOCUMENT_LIMITS)).toMatchObject({ ok: false, error: expect.stringMatching(/macros/) })
    const blank = await deckWith({ 1: [] })
    expect(readSlideDeck(blank, 'blank.pptx', SHELF_DOCUMENT_LIMITS)).toMatchObject({ ok: false, error: expect.stringMatching(/no text/) })
  })

  it('a slide of a million unclosed paragraphs is read in one pass, not quadratically', async () => {
    const zip = new JSZip()
    zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="p"/>')
    zip.file('ppt/slides/slide1.xml', `<a:p><a:r><a:t>Real words</a:t></a:r></a:p>${'<a:p> '.repeat(300_000)}`)
    const deck = Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    const started = Date.now()
    const read = readSlideDeck(deck, 'hostile.pptx', SHELF_DOCUMENT_LIMITS)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(read).toMatchObject({ ok: true, document: { sections: [{ label: 'slide 1', text: 'Real words' }] } })
  })

  it('an out-of-range or lone-surrogate entity is dropped, never thrown or stored', async () => {
    const deck = await deckWith({ 1: [['A&#x110000;B&#xD800;C&#99999999999;D&#65;']] })
    expect(readSlideDeck(deck, 'odd.pptx', SHELF_DOCUMENT_LIMITS)).toMatchObject({ ok: true, document: { sections: [{ text: 'ABCDA' }] } })
  })

  it('a slide too large to be real is refused as damaged', async () => {
    const deck = await deckWith({ 1: [['x'.repeat(3 * 1024 * 1024)]] })
    expect(readSlideDeck(deck, 'big.pptx', SHELF_DOCUMENT_LIMITS)).toMatchObject({ ok: false, error: expect.stringMatching(/damaged/) })
  })

  it('stops at the page cap and says it did', async () => {
    const deck = await deckWith({ 1: [['a']], 2: [['b']], 3: [['c']] })
    const read = readSlideDeck(deck, 'd.pptx', { ...SHELF_DOCUMENT_LIMITS, maxPages: 2 })
    expect(read).toMatchObject({ ok: true, document: { pages_read: 2, truncated: true } })
  })
})

describe('the shelf reads past the chat\'s page cap', () => {
  it('a 60-page PDF: the chat reads 50, the shelf reads all 60', async () => {
    const pdf = pdfWith(Array.from({ length: 60 }, (_, i) => `Page ${i + 1} text`))
    const chat = await readUploadedDocument(pdf, 'long.pdf')
    const shelf = await readUploadedDocument(pdf, 'long.pdf', SHELF_DOCUMENT_LIMITS)
    expect(chat).toMatchObject({ ok: true, document: { pages_read: CHAT_DOCUMENT_MAX_PAGES, truncated: true } })
    expect(shelf).toMatchObject({ ok: true, document: { pages_read: 60, truncated: false } })
  })
})
