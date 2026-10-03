/**
 * ENG-978 — read an uploaded PDF or Word report's text, ONCE, at upload (`chat-document/finalize`).
 * SERVER ONLY, and imported by that route alone: it is the only module that loads a document parser,
 * so neither the composer's bundle nor the agent's workflow step ever carries one. Everything after
 * upload reads the stored text through `chat-documents.ts`.
 *
 * The posture, in order:
 *   - the SNIFFED bytes decide, never the declared type or the extension (a `.pdf` that is really a
 *     zip is refused, and so is a Word file that carries macros);
 *   - a size cap at the door (the upload routes), a zip-expansion cap before Word is unpacked, and a
 *     page cap and a text cap on what is kept;
 *   - text only: pdf.js runs with `isEvalSupported: false` (unpdf's default) and mammoth reads the
 *     document XML — no macro, script or embedded object is ever executed or followed.
 */

import {
  CHAT_DOCUMENT_MAX_PAGES,
  CHAT_DOCUMENT_MAX_TEXT_BYTES,
  type ChatDocumentKind,
} from '@/lib/agent/chat-attachments'
import type { ChatDocumentText } from '@/lib/agent/chat-documents'
import { inflateRawSync } from 'node:zlib'

export type ChatDocumentRead =
  | { ok: true; document: ChatDocumentText }
  | { ok: false; error: string }

/** What a Word file may expand to when unzipped. A real report is a few MB; a zip bomb is not. */
const MAX_DOCX_EXPANDED_BYTES = 60 * 1024 * 1024
const MAX_DOCX_ENTRIES = 5_000
/** A section handed to the model (a page, or a run of Word paragraphs) is at most this long (the tool contract clips at 8,000). */
const SECTION_CHARS = 6_000
/** How long the upload may spend reading a PDF (finalize's function allows 60 s in all). */
const PDF_READ_DEADLINE_MS = 30_000

/** Identify a PDF (`%PDF-` near the start) or a Word .docx (a zip holding `word/document.xml`). */
export function sniffDocument(buffer: Buffer): ChatDocumentKind | null {
  if (buffer.length < 8) return null
  // The PDF spec lets the header sit anywhere in the first 1,024 bytes.
  if (buffer.subarray(0, 1024).includes('%PDF-')) return 'pdf'
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04
  if (isZip) return zipEntries(buffer)?.names.includes('word/document.xml') ? 'docx' : null
  return null
}

interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  localHeaderOffset: number
}

/**
 * The zip's central directory: its entries. Null when it cannot be read (truncated, ZIP64, more
 * entries than any report has). The sizes here are the file's own CLAIMS — {@link zipExpandsWithin}
 * measures what the entries really inflate to.
 */
function zipEntries(buffer: Buffer): { names: string[]; entries: ZipEntry[] } | null {
  const EOCD = 0x06054b50
  const CENTRAL = 0x02014b50
  const searchFrom = Math.max(0, buffer.length - 65_557)
  let eocd = -1
  for (let i = buffer.length - 22; i >= searchFrom; i--) {
    if (buffer.readUInt32LE(i) === EOCD) { eocd = i; break }
  }
  if (eocd < 0) return null
  const count = buffer.readUInt16LE(eocd + 10)
  const offset = buffer.readUInt32LE(eocd + 16)
  if (count === 0xffff || offset === 0xffffffff || count > MAX_DOCX_ENTRIES) return null
  const entries: ZipEntry[] = []
  let at = offset
  for (let n = 0; n < count; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) return null
    const compressedSize = buffer.readUInt32LE(at + 20)
    const localHeaderOffset = buffer.readUInt32LE(at + 42)
    if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) return null
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    if (at + 46 + nameLength > buffer.length) return null
    entries.push({
      name: buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8'),
      method: buffer.readUInt16LE(at + 10),
      compressedSize,
      localHeaderOffset,
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return { names: entries.map((entry) => entry.name), entries }
}

/**
 * Does the whole zip inflate to at most `limit` bytes? Measured by inflating each entry ourselves
 * with a hard output ceiling — never from the sizes the file declares, which a bomb can lie about —
 * BEFORE mammoth unzips anything. False for an entry we cannot read (encrypted, an unknown method).
 */
function zipExpandsWithin(buffer: Buffer, entries: readonly ZipEntry[], limit: number): boolean {
  const LOCAL = 0x04034b50
  let left = limit
  for (const entry of entries) {
    const at = entry.localHeaderOffset
    if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== LOCAL) return false
    if ((buffer.readUInt16LE(at + 6) & 0x1) !== 0) return false // encrypted
    const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28)
    const data = buffer.subarray(start, start + entry.compressedSize)
    if (entry.method === 0) {
      left -= data.length
    } else if (entry.method === 8) {
      try {
        left -= inflateRawSync(data, { maxOutputLength: Math.max(1, left + 1) }).length
      } catch {
        return false // past the ceiling (RangeError), or not valid deflate
      }
    } else {
      return false
    }
    if (left < 0) return false
  }
  return true
}

/**
 * Collapse runs of spaces and blank lines; keep paragraph breaks. Control characters go: pdf.js emits
 * NUL for glyphs it cannot map, and Postgres refuses `\u0000` in text and jsonb.
 */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Join a PDF's hard-wrapped lines back into their sentences. pdf.js ends every printed line with a
 * newline, so "…adjusted for seasonal variation⏎and holiday…, up 1.2 percent⏎(±0.4 percent)" reaches
 * every reader as fragments — and the number check (ENG-987) reads a newline as a sentence break, so a
 * figure the operator's report states plainly was held as invented (staging, ENG-978 proof, 2 Oct). A
 * line is a continuation when it starts in lower case or with an opening bracket, a ± or a %, when the
 * line before ends mid-clause (a comma, a semicolon, a dash), or when it starts with a figure and the line
 * before ended in a lower-case word; headings, table rows and blank-line paragraph breaks stay.
 */
export function unwrapPdfLines(text: string): string {
  return text
    // A compound broken at the line end keeps its hyphen and loses the break ("trading-⏎day").
    .replace(/(?<=\p{Ll})-\n(?=\p{Ll})/gu, '-')
    // Only a single newline: a blank line is a paragraph break and stays one. A figure that starts a
    // line continues one that ended mid-sentence in lower case ("…up⏎1.2 percent"); a table row ending
    // in a number does not, so rows keep their breaks.
    .replace(/(?<!\n)\n(?!\n)(?:(?=[\p{Ll}(±%])|(?<=[,;\u2013\u2014-]\n)|(?<=\p{Ll}\n)(?=[\d$€£]))/gu, ' ')
}

/**
 * The first `length` UTF-16 units of `text`, backed off one when the cut would split a surrogate pair
 * (half an emoji is invalid in Postgres text and jsonb).
 */
function cutAt(text: string, length: number): string {
  if (length <= 0 || length >= text.length) return text.slice(0, Math.max(0, length))
  const code = text.charCodeAt(length - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length)
}

/** What a section costs in a tool result: its label and text as JSON, in UTF-8 bytes. */
export function sectionBytes(section: { label: string; text: string }): number {
  return Buffer.byteLength(JSON.stringify(section), 'utf8')
}

/**
 * Keep sections in order until the byte budget ({@link CHAT_DOCUMENT_MAX_TEXT_BYTES}) is spent; the
 * one that crosses it is cut to the longest start that still fits.
 */
function withinBudget(sections: Array<{ label: string; text: string }>): { sections: Array<{ label: string; text: string }>; cut: boolean } {
  const kept: Array<{ label: string; text: string }> = []
  let left = CHAT_DOCUMENT_MAX_TEXT_BYTES
  for (const section of sections) {
    const cost = sectionBytes(section)
    if (cost <= left) {
      kept.push(section)
      left -= cost
      continue
    }
    let low = 0
    let high = section.text.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (sectionBytes({ label: section.label, text: cutAt(section.text, mid) }) <= left) low = mid
      else high = mid - 1
    }
    const text = cutAt(section.text, low)
    if (text) kept.push({ label: section.label, text })
    return { sections: kept, cut: true }
  }
  return { sections: kept, cut: false }
}

const NO_TEXT = (name: string) =>
  `"${name}" has no text we can read — it looks like a scanned document. Attach a PDF with selectable text, or screenshots of the pages.`

class ReadTimedOut extends Error {}

/** `work`, or a {@link ReadTimedOut} once `deadline` passes — whichever comes first. */
async function beforeDeadline<T>(work: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ReadTimedOut()), Math.max(0, deadline - Date.now()))
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

const TOOK_TOO_LONG = (name: string) =>
  `"${name}" took too long to read. Try exporting it again as a PDF, or attach just the pages you need.`

async function readPdf(buffer: Buffer, name: string): Promise<ChatDocumentRead> {
  // ONE budget for opening and reading: a pathological PDF stops at it and says the read stopped short.
  const deadline = Date.now() + PDF_READ_DEADLINE_MS
  const { getDocumentProxy } = await import('unpdf')
  const opening = getDocumentProxy(new Uint8Array(buffer))
  let pdf: Awaited<typeof opening>
  try {
    pdf = await beforeDeadline(opening, deadline)
  } catch (e) {
    if (e instanceof ReadTimedOut) {
      // The open keeps going after we stop waiting: free the document whenever it does arrive.
      opening.then((late) => late.destroy()).catch(() => undefined)
      return { ok: false, error: TOOK_TOO_LONG(name) }
    }
    const message = (e as Error)?.name === 'PasswordException' || /password/i.test((e as Error)?.message ?? '')
      ? `"${name}" is password-protected. Remove the password and attach it again.`
      : `"${name}" could not be opened as a PDF — it may be damaged. Try exporting it again.`
    return { ok: false, error: message }
  }
  try {
    const totalPages = pdf.numPages
    const pagesToRead = Math.min(totalPages, CHAT_DOCUMENT_MAX_PAGES)
    const pages: Array<{ label: string; text: string }> = []
    let bytes = 0
    let visited = 0
    let timedOut = false
    for (let n = 1; n <= pagesToRead && bytes < CHAT_DOCUMENT_MAX_TEXT_BYTES; n++) {
      let text: string
      try {
        const content = await beforeDeadline(pdf.getPage(n).then((page) => page.getTextContent()), deadline)
        text = unwrapPdfLines(tidy(content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
          .join('')))
      } catch (e) {
        if (!(e instanceof ReadTimedOut)) throw e
        timedOut = true
        break
      }
      visited = n
      // A dense page is split so no section passes the tool contract's 8,000-character field clip.
      for (let at = 0, part = 1; at < text.length; part++) {
        const piece = cutAt(text.slice(at), SECTION_CHARS)
        pages.push({ label: text.length > SECTION_CHARS ? `page ${n} (part ${part})` : `page ${n}`, text: piece })
        at += piece.length
      }
      bytes += Buffer.byteLength(JSON.stringify(text), 'utf8')
    }
    // A slow PDF that ran out of time before any text is not a scan: say what happened.
    if (pages.length === 0) return { ok: false, error: timedOut ? TOOK_TOO_LONG(name) : NO_TEXT(name) }
    const { sections, cut } = withinBudget(pages)
    return {
      ok: true,
      document: {
        v: 1,
        name,
        kind: 'pdf',
        total_pages: totalPages,
        // The text cap can stop the read mid-page: then the last page kept is the last page read.
        pages_read: cut ? Number(/^page (\d+)/.exec(sections[sections.length - 1]?.label ?? '')?.[1] ?? visited) : visited,
        truncated: cut || visited < totalPages,
        sections,
      },
    }
  } finally {
    await pdf.destroy().catch(() => undefined)
  }
}

async function readDocx(buffer: Buffer, name: string): Promise<ChatDocumentRead> {
  const zip = zipEntries(buffer)
  if (!zip || !zip.names.includes('word/document.xml')) {
    return { ok: false, error: `"${name}" could not be opened as a Word document — it may be damaged. Try saving it again as .docx.` }
  }
  // A macro-enabled file (.docm, or a .docx renamed from one) carries its code here. We would never
  // run it, but a file that brings one is not a report we take.
  if (zip.names.some((entry) => /(^|\/)vbaProject\.bin$/i.test(entry))) {
    return { ok: false, error: `"${name}" contains macros, so it can't be attached. Save it as a plain .docx (or PDF) and attach that.` }
  }
  if (!zipExpandsWithin(buffer, zip.entries, MAX_DOCX_EXPANDED_BYTES)) {
    return { ok: false, error: `"${name}" is too large to read once unpacked. Save it as a PDF and attach that.` }
  }
  let raw: string
  try {
    const mammoth = await import('mammoth')
    raw = (await mammoth.extractRawText({ buffer })).value ?? ''
  } catch {
    return { ok: false, error: `"${name}" could not be opened as a Word document — it may be damaged. Try saving it again as .docx.` }
  }
  const text = tidy(raw)
  if (!text) return { ok: false, error: `"${name}" has no text in it.` }
  // Word has no pages to cite, so the text is split into sections on paragraph breaks.
  const sections: Array<{ label: string; text: string }> = []
  let current = ''
  // A paragraph longer than a section is cut into section-sized pieces, never dropped.
  const pieces = text.split('\n').flatMap((paragraph) => {
    const out: string[] = []
    for (let at = 0; at < paragraph.length;) {
      const piece = cutAt(paragraph.slice(at), SECTION_CHARS)
      out.push(piece)
      at += piece.length
    }
    return out
  })
  for (const piece of pieces) {
    if (current && current.length + piece.length + 1 > SECTION_CHARS) {
      sections.push({ label: `section ${sections.length + 1}`, text: current })
      current = ''
    }
    current = current ? `${current}\n${piece}` : piece
  }
  if (current) sections.push({ label: `section ${sections.length + 1}`, text: current })
  const kept = withinBudget(sections)
  return {
    ok: true,
    document: { v: 1, name, kind: 'docx', total_pages: null, pages_read: null, truncated: kept.cut, sections: kept.sections },
  }
}

/** Read an uploaded document's text. Never throws: every failure is a sentence the operator can act on. */
export async function readUploadedDocument(buffer: Buffer, name: string): Promise<ChatDocumentRead> {
  const label = name.replace(/["\n\r]/g, '').slice(0, 120) || 'The file'
  const kind = sniffDocument(buffer)
  if (!kind) {
    return { ok: false, error: `"${label}" isn't a PDF or a Word (.docx) file. Older .doc files: save as .docx or PDF first.` }
  }
  try {
    return kind === 'pdf' ? await readPdf(buffer, label) : await readDocx(buffer, label)
  } catch (e) {
    console.error('[chat-documents] read failed:', (e as Error)?.message)
    return { ok: false, error: `"${label}" could not be read. Try exporting it again as a PDF.` }
  }
}
