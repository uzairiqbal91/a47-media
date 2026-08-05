import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import puppeteer from 'puppeteer'
import type {
  CarouselRenderInput,
  RenderedCarouselSlide,
} from '@/lib/content/carousel-render-contract'
import { buildCarouselSlideHtml } from '@/lib/content/carousel-html'

function safeName(value: string): string {
  return value.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'carousel'
}

export async function renderHtmlCarouselLocally(
  input: CarouselRenderInput,
  outputDir: string,
): Promise<RenderedCarouselSlide[]> {
  await mkdir(outputDir, { recursive: true })
  const browser = await puppeteer.launch({
    headless: true,
    ...(process.env.PUPPETEER_EXECUTABLE_PATH
      ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
      : {}),
    protocolTimeout: 60_000,
    args: ['--disable-gpu', '--disable-dev-shm-usage'],
  })
  const rendered: RenderedCarouselSlide[] = []

  try {
    const page = await browser.newPage()
    await page.setViewport({ width: input.width, height: input.height, deviceScaleFactor: 1 })

    for (const slide of input.slides) {
      const stem = `${safeName(input.runId)}-${slide.position.toString().padStart(2, '0')}`
      const htmlPath = path.join(outputDir, `${stem}.html`)
      const pngPath = path.join(outputDir, `${stem}.png`)
      const html = buildCarouselSlideHtml(input, slide)
      await writeFile(htmlPath, html, 'utf8')
      await page.setContent(html, { waitUntil: 'load' })
      await page.waitForFunction(() => document.documentElement.dataset.renderReady === 'true')
      const metrics = await page.evaluate(() => {
        const fit = document.querySelector<HTMLElement>('.fit')
        const photo = document.querySelector<HTMLElement>('.photo')
        const rect = fit?.getBoundingClientRect()
        const backgroundImage = photo ? getComputedStyle(photo).backgroundImage : 'none'
        let slotMetrics: RenderedCarouselSlide['slotMetrics']
        try {
          slotMetrics = JSON.parse(document.documentElement.dataset.slotMetrics ?? '{}')
        } catch {
          slotMetrics = undefined
        }
        const slots = Object.values(slotMetrics ?? {})
        const contentBottom = slots.length > 0
          ? Math.max(...slots.map((slot) => (slot.y + slot.height) * document.documentElement.clientHeight))
          : rect?.bottom ?? 0
        const contentOverflow = slots.length > 0
          ? slots.some((slot) => slot.overflow || slot.y + slot.height > 1.001)
          : contentBottom > document.documentElement.clientHeight - 20
        return {
          fitScale: Number(document.documentElement.dataset.fit ?? '1'),
          headingFontLoaded: document.documentElement.dataset.headingFontLoaded === 'true',
          bodyFontLoaded: document.documentElement.dataset.bodyFontLoaded === 'true',
          bodyBoldFontLoaded: document.documentElement.dataset.bodyBoldFontLoaded === 'true',
          accentFontLoaded: document.documentElement.dataset.accentFontLoaded === 'true',
          renderReady: document.documentElement.dataset.renderReady === 'true',
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
          contentBottom,
          contentOverflow,
          imageRendered: Boolean(photo && backgroundImage !== 'none'),
          styleArchetypeId: document.body.dataset.styleArchetype,
          styleArchetypeRole: document.body.dataset.styleArchetypeRole,
          slotMetrics,
        }
      })
      await page.screenshot({
        path: pngPath as `${string}.png`,
        type: 'png',
        fullPage: false,
        captureBeyondViewport: false,
      })
      rendered.push({
        position: slide.position,
        htmlPath,
        pngPath,
        ...metrics,
        imageAssigned: Boolean(slide.resolvedImageUrl),
      })
    }
  } finally {
    await browser.close()
  }

  return rendered
}
