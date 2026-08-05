import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { ApifyClient } from 'apify-client'
import dotenv from 'dotenv'
import sharp from 'sharp'

import { parseCarouselEvalCorpus } from '../src/lib/content/eval/carousel-eval-schema'
import { analyzeCarouselStyleReferenceBuffers } from '../src/lib/content/carousel-style-profile'
import { downloadImageAsBase64 } from '../src/lib/net/safe-fetch'

dotenv.config({ path: '.env.local' })

const datasetId =
  process.argv.find((arg) => arg.startsWith('--dataset='))?.slice('--dataset='.length) ??
  'xssW1Q31T8JeKDTrc'
const corpusPath = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--corpus='))?.slice('--corpus='.length) ??
    'tests/fixtures/carousel-eval/pilot.json',
)
const outputRoot = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ??
    'test-output/carousel-eval/captures',
)

type ActorPost = {
  url?: string
  displayUrl?: string
  images?: string[]
  childPosts?: Array<{ displayUrl?: string; images?: string[] }>
}

function slideUrls(post: ActorPost): string[] {
  const children = Array.isArray(post.childPosts) ? post.childPosts : []
  const childUrls = children
    .map((child) => child.displayUrl ?? child.images?.[0])
    .filter((url): url is string => Boolean(url))
  if (childUrls.length > 0) return childUrls
  if (Array.isArray(post.images) && post.images.length > 0) return post.images
  return post.displayUrl ? [post.displayUrl] : []
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < values.length) {
      const index = cursor++
      results[index] = await mapper(values[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker))
  return results
}

async function main(): Promise<void> {
  const token = process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim()
  if (!token) throw new Error('APIFY_TOKEN or APIFY_API_KEY is required')
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    throw new Error('OPENROUTER_API_KEY is required for full style analysis')
  }

  const corpus = parseCarouselEvalCorpus(JSON.parse(await readFile(corpusPath, 'utf8')))
  const client = new ApifyClient({ token })
  const { items } = await client.dataset(datasetId).listItems({ clean: true })
  const profiles = new Map(
    items
      .filter((item): item is Record<string, unknown> & { username: string } =>
        typeof item.username === 'string',
      )
      .map((item) => [item.username, item]),
  )
  const summary: Array<Record<string, unknown>> = []

  for (const account of corpus.accounts) {
    if (account.selectedStyle.status === 'unavailable') {
      summary.push({
        accountId: account.id,
        status: 'skipped',
        reasonCode: account.selectedStyle.reasonCode,
      })
      continue
    }
    const selectedStyle = account.selectedStyle
    const actorProfile = profiles.get(account.instagramHandle)
    const posts = Array.isArray(actorProfile?.latestPosts)
      ? actorProfile.latestPosts as ActorPost[]
      : []
    const post = posts.find((candidate) => candidate.url === selectedStyle.postUrl)
    const urls = post ? slideUrls(post) : []
    const accountDir = path.join(outputRoot, account.id)
    const referenceDir = path.join(accountDir, 'reference')
    await mkdir(referenceDir, { recursive: true })

    if (urls.length !== selectedStyle.expectedSlideCount) {
      const failure = {
        accountId: account.id,
        status: 'failed',
        reasonCode: 'reference_slide_count_mismatch',
        expected: selectedStyle.expectedSlideCount,
        actual: urls.length,
      }
      await writeFile(path.join(accountDir, 'capture.json'), JSON.stringify(failure, null, 2))
      summary.push(failure)
      continue
    }

    const buffers = await mapWithConcurrency(urls, 3, async (url, index) => {
      const downloaded = await downloadImageAsBase64(url)
      if (!downloaded) throw new Error(`Could not download ${account.id} slide ${index + 1}`)
      const buffer = Buffer.from(downloaded.base64, 'base64')
      const normalized = await sharp(buffer).rotate().png().toBuffer()
      await writeFile(
        path.join(referenceDir, `${String(index + 1).padStart(2, '0')}.png`),
        normalized,
      )
      return normalized
    })
    const styleProfile = await analyzeCarouselStyleReferenceBuffers(buffers)
    const capture = {
      accountId: account.id,
      instagramHandle: account.instagramHandle,
      sourcePostUrl: account.selectedStyle.postUrl,
      capturedAt: new Date().toISOString(),
      slideCount: buffers.length,
      referenceFiles: buffers.map((_, index) =>
        `reference/${String(index + 1).padStart(2, '0')}.png`,
      ),
      styleProfileFile: 'style-profile.json',
    }
    await Promise.all([
      writeFile(path.join(accountDir, 'capture.json'), JSON.stringify(capture, null, 2)),
      writeFile(path.join(accountDir, 'style-profile.json'), JSON.stringify(styleProfile, null, 2)),
    ])
    summary.push({
      accountId: account.id,
      status: 'captured',
      slides: buffers.length,
      archetypes: styleProfile.slideArchetypes.length,
      referenceSequence: styleProfile.referenceSequence.length,
    })
  }

  await mkdir(outputRoot, { recursive: true })
  await writeFile(path.join(outputRoot, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ datasetId, outputRoot, results: summary }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
