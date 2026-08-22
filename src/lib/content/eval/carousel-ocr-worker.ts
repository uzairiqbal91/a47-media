import 'server-only'

import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

export interface LazyCarouselOcrSession {
  worker: CarouselOcrWorker
  terminate(): Promise<void>
}

/**
 * A scan batch shares one lazy Tesseract worker. Gemini remains the primary analyser; the OCR
 * runtime is downloaded/initialised only when a slide is missing usable text geometry. Calls are
 * serialised because one Tesseract worker cannot safely recognise two images concurrently.
 */
export function createLazyCarouselOcrSession(): LazyCarouselOcrSession {
  let instance: Promise<Worker> | null = null
  let queue: Promise<void> = Promise.resolve()

  const getWorker = () => {
    instance ??= createWorker('eng', OEM.LSTM_ONLY, {
      cachePath: join(tmpdir(), 'a47-tesseract-cache'),
    }).then(async (created) => {
      await created.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
      return created
    })
    return instance
  }

  const worker: CarouselOcrWorker = {
    recognize(image, options, output) {
      const task = queue.then(async () => {
        const created = await getWorker()
        const result = await created.recognize(image, options, output)
        return {
          data: {
            blocks: result.data.blocks?.map((block) => ({
              confidence: block.confidence,
              paragraphs: block.paragraphs.map((paragraph) => ({
                confidence: paragraph.confidence,
                text: paragraph.text,
                bbox: paragraph.bbox,
                lines: paragraph.lines.map((line) => ({ text: line.text })),
              })),
            })) ?? null,
          },
        }
      })
      queue = task.then(() => undefined, () => undefined)
      return task
    },
  }

  return {
    worker,
    async terminate() {
      await queue
      if (instance) await (await instance).terminate()
    },
  }
}
