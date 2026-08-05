import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import dotenv from 'dotenv'
import { createWorker, PSM } from 'tesseract.js'

import { analyzeCarouselStyleReferenceBuffers } from '../src/lib/content/carousel-style-profile'
import { compileCarouselReferenceLayouts } from '../src/lib/content/compile-carousel-reference-layout'
import {
  analyseReferenceSlide,
  referenceCarouselAnalysisSchema,
} from '../src/lib/content/eval/carousel-reference-analysis'

dotenv.config({ path: '.env.local' })

const root = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--root='))?.slice('--root='.length) ??
    'test-output/carousel-eval/captures',
)
const selected = process.argv
  .filter((arg) => arg.startsWith('--account='))
  .map((arg) => arg.slice('--account='.length))

async function main(): Promise<void> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) throw new Error('OPENROUTER_API_KEY is required')
  const accounts = selected.length > 0
    ? selected
    : (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()

  const ocrWorker = await createWorker('eng')
  await ocrWorker.setParameters({
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    preserve_interword_spaces: '1',
  })
  try {
    for (const account of accounts) {
      const referenceDir = path.join(root, account, 'reference')
      const files = (await readdir(referenceDir))
        .filter((file) => file.endsWith('.png'))
        .sort()
      const buffers = await Promise.all(files.map((file) => readFile(path.join(referenceDir, file))))
      const slides = []
      for (let index = 0; index < buffers.length; index += 1) {
        slides.push(await analyseReferenceSlide({
          buffer: buffers[index],
          position: index + 1,
          ocrWorker,
        }))
      }
      const componentAnalysis = referenceCarouselAnalysisSchema.parse({
        version: 1,
        accountId: account,
        analysedAt: new Date().toISOString(),
        slides,
      })
      const detectedProfile = await analyzeCarouselStyleReferenceBuffers(buffers)
      const profile = compileCarouselReferenceLayouts(detectedProfile, componentAnalysis)
      await Promise.all([
        writeFile(
          path.join(root, account, 'style-profile.json'),
          JSON.stringify(profile, null, 2),
        ),
        writeFile(
          path.join(root, account, 'component-analysis.json'),
          JSON.stringify(componentAnalysis, null, 2),
        ),
      ])
      console.log(JSON.stringify({
        account,
        slides: buffers.length,
        componentAnalysis: componentAnalysis.slides.map((slide) => ({
          position: slide.position,
          status: slide.status,
          slideType: slide.slideType,
          components: slide.components.length,
        })),
        archetypes: profile.slideArchetypes.map((archetype) => archetype.id),
        sequence: profile.referenceSequence.map((entry) => entry.archetypeId),
      }, null, 2))
    }
  } finally {
    await ocrWorker.terminate()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
