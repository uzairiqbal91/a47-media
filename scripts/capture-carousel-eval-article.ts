import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as cheerio from 'cheerio'

import { downloadImageAsBase64, safeFetch } from '../src/lib/net/safe-fetch'

const articleUrl =
  process.argv.find((arg) => arg.startsWith('--url='))?.slice('--url='.length) ??
  'https://www.thestar.com.my/news/education/2026/07/28/govt-to-offer-free-ai-subscriptions-for-100000-youths-says-pm'
const outputRoot = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ??
    'test-output/carousel-eval/article',
)

async function main(): Promise<void> {
  const response = await safeFetch(articleUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; A47CarouselEval/1.0)',
      accept: 'text/html,application/xhtml+xml',
    },
  })
  if (!response.ok) throw new Error(`Article fetch failed: ${response.status}`)
  const html = await response.text()
  const $ = cheerio.load(html)
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    $('title').text().trim()
  const description =
    $('meta[property="og:description"]').attr('content')?.trim() ||
    $('meta[name="description"]').attr('content')?.trim()
  const imageUrl =
    $('meta[property="og:image"]').attr('content')?.trim() ||
    $('meta[name="twitter:image"]').attr('content')?.trim()
  if (!imageUrl) throw new Error('Article page has no og:image or twitter:image')

  const image = await downloadImageAsBase64(new URL(imageUrl, articleUrl).toString())
  if (!image) throw new Error(`Could not download article image: ${imageUrl}`)
  const mime = image.mime
  const extension = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg'
  const imageBuffer = Buffer.from(image.base64, 'base64')

  await mkdir(outputRoot, { recursive: true })
  await Promise.all([
    writeFile(path.join(outputRoot, `lead.${extension}`), imageBuffer),
    writeFile(
      path.join(outputRoot, 'article.json'),
      JSON.stringify(
        {
          articleUrl,
          title,
          description,
          imageUrl,
          localImage: `lead.${extension}`,
          capturedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    ),
  ])
  console.log(JSON.stringify({ title, imageUrl, localImage: `lead.${extension}` }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
