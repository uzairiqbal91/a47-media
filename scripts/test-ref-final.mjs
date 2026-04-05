/**
 * Final definitive test: download each output and compare file sizes.
 * If reference images are being used, the output should look noticeably different
 * from the no-reference baseline. We also print URLs for manual inspection.
 */

const API_KEY = '731266fc-3af3-416b-9601-288861183617'
const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'seedream-5-0-260128'

const REF1 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861797767.jpg'
const REF2 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861812715.jpg'

// Specific prompt that references the input images
const PROMPT = 'Replace the character in Image 2 wearing the red headphones from Image 1, keep the same conference background, editorial photography style'

const tests = [
  { name: 'A) image_urls: [url1, url2]', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image_urls: [REF1, REF2] } },
  { name: 'B) image: [url1, url2]', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: [REF1, REF2] } },
  { name: 'C) image: url1 (single)', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: REF1 } },
  { name: 'D) no reference', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false } },
]

for (const test of tests) {
  console.log(`\n=== ${test.name} ===`)
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(test.body),
  })

  if (!res.ok) {
    const err = await res.text()
    console.log(`FAILED ${res.status}: ${err.slice(0, 200)}`)
    continue
  }

  const data = await res.json()
  const url = data?.data?.[0]?.url
  console.log(`Output: ${url}`)

  // Download and check size
  if (url) {
    const imgRes = await fetch(url)
    const buf = await imgRes.arrayBuffer()
    console.log(`Size: ${(buf.byteLength / 1024).toFixed(0)} KB`)
  }

  await new Promise(r => setTimeout(r, 3000))
}

console.log('\n\nDone! Compare the output URLs above visually.')
console.log(`\nReference images:`)
console.log(`REF1 (headphones): ${REF1}`)
console.log(`REF2 (woman): ${REF2}`)
console.log(`\nPrompt: ${PROMPT}`)
