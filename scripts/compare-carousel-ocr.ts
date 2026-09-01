/**
 * Contained OCR comparison for the selected Instagram carousel cover.
 *
 * It reads the already-generated local audit to locate the source image, runs a server-only
 * Tesseract worker, and prints OCR words/boxes beside the Gemini components persisted in the
 * report. It does not write Supabase or change ingestion behavior.
 *
 * Run: node --import tsx scripts/compare-carousel-ocr.ts
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createWorker, OEM, PSM } from 'tesseract.js'

import {
  extractOcrTextComponents,
  type CarouselOcrWorker,
} from '../src/lib/content/eval/carousel-reference-analysis'

const AUDIT_PATH = new URL('../public/instagram-carousel-detection-audit.html', import.meta.url)

function sourceUrls(audit: string): string[] {
  const match = audit.match(/const\s+urls\s*=\s*\[([\s\S]*?)\];/)
  if (!match) throw new Error('Could not find the source URLs in the carousel audit')
  return JSON.parse(`[${match[1]}]`) as string[]
}

async function main() {
  const audit = await readFile(AUDIT_PATH, 'utf8')
  const [coverUrl] = sourceUrls(audit)
  if (!coverUrl) throw new Error('The carousel audit has no cover image')

  const response = await fetch(coverUrl)
  if (!response.ok) throw new Error(`Cover download failed: HTTP ${response.status}`)
  const cover = Buffer.from(await response.arrayBuffer())

  const startedAt = performance.now()
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    cachePath: join(tmpdir(), 'a47-tesseract-cache'),
  })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })

  try {
    const components = await extractOcrTextComponents(
      cover,
      worker as unknown as CarouselOcrWorker,
    )
    const elapsedMs = Math.round(performance.now() - startedAt)
    const memoryMb = Math.round(process.memoryUsage().rss / 1024 / 1024)

    console.log(JSON.stringify({
      source: 'selected_carousel_cover',
      engine: 'tesseract.js',
      languages: ['eng'],
      elapsedMs,
      processRssMb: memoryMb,
      ocrComponents: components.map((component) => ({
        role: component.role,
        text: component.text,
        confidence: component.evidence.confidence,
        box: component.box,
        lineCount: component.lineCount,
        wordCount: component.wordCount,
      })),
      geminiPersistedComponents: [
        { role: 'progress', text: '01 / 07 →' },
        { role: 'body', text: "Here's the exact setup." },
        { role: 'footer', text: '@SEBASTIANHARDY_' },
        { role: 'footer', text: 'SAVE FOR LATER' },
      ],
      geminiDroppedComponents: 1,
      visuallyExpectedButMissingFromGemini: [
        "CHINA'S $12 GLM-5.3",
        'IS MOCKING FABLE 5',
      ],
    }, null, 2))
  } finally {
    await worker.terminate()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
