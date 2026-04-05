/**
 * Test which parameter format actually influences the output.
 * Downloads output images for visual comparison.
 * Also downloads reference images for context.
 */
import { writeFileSync, mkdirSync } from 'fs'

const API_KEY = '731266fc-3af3-416b-9601-288861183617'
const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'seedream-5-0-260128'

const REF1 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861797767.jpg'
const REF2 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861812715.jpg'

// Use a distinctive prompt so we can see if references influence the style
const PROMPT = 'woman wearing red headphones at a conference'

const outDir = 'scripts/test-output'
mkdirSync(outDir, { recursive: true })

// Download reference images first
console.log('Downloading reference images...')
for (const [i, url] of [REF1, REF2].entries()) {
  const res = await fetch(url)
  const buf = Buffer.from(await res.arrayBuffer())
  writeFileSync(`${outDir}/ref${i + 1}.jpg`, buf)
  console.log(`  ref${i + 1}.jpg saved`)
}

const tests = [
  { name: '1_image_urls_array', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image_urls: [REF1, REF2] } },
  { name: '2_image_array', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: [REF1, REF2] } },
  { name: '3_image_single', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: REF1 } },
  { name: '4_no_reference', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false } },
]

for (const test of tests) {
  console.log(`\nGenerating: ${test.name}...`)
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(test.body),
  })

  if (!res.ok) {
    console.log(`  FAILED: ${res.status}`)
    continue
  }

  const data = await res.json()
  const url = data?.data?.[0]?.url
  if (!url) { console.log('  No URL'); continue }

  // Download the output image
  const imgRes = await fetch(url)
  const buf = Buffer.from(await imgRes.arrayBuffer())
  const ext = imgRes.headers.get('content-type')?.includes('jpeg') ? 'jpg' : 'png'
  writeFileSync(`${outDir}/${test.name}.${ext}`, buf)
  console.log(`  Saved: ${test.name}.${ext}`)

  await new Promise(r => setTimeout(r, 2000))
}

console.log(`\nDone! Check ${outDir}/ to compare images visually.`)
console.log('ref1.jpg + ref2.jpg = reference inputs')
console.log('Compare outputs to see which format actually used the references.')
