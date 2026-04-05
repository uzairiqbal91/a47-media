/**
 * Test which Seedream parameter format actually passes reference images.
 * Tests: image_urls (array), image (array), image (single)
 */

const API_KEY = '731266fc-3af3-416b-9601-288861183617'
const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'seedream-5-0-260128'

const REF1 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861797767.jpg'
const REF2 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861812715.jpg'

const PROMPT = 'woman wearing red headphones at a conference'

const tests = [
  {
    name: 'Format 1: image_urls (array of 2)',
    body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image_urls: [REF1, REF2] },
  },
  {
    name: 'Format 2: image (array of 2)',
    body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: [REF1, REF2] },
  },
  {
    name: 'Format 3: image (single string)',
    body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: REF1 },
  },
  {
    name: 'Format 4: image_urls (array of 2) + image (first one)',
    body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image_urls: [REF1, REF2], image: REF1 },
  },
  {
    name: 'Format 5: no reference (baseline)',
    body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false },
  },
]

async function runTest(test) {
  console.log(`\n=== ${test.name} ===`)
  console.log(`Request keys: ${Object.keys(test.body).join(', ')}`)

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify(test.body),
    })

    const text = await res.text()
    console.log(`Status: ${res.status}`)

    if (res.ok) {
      const data = JSON.parse(text)
      const url = data?.data?.[0]?.url
      console.log(`SUCCESS — Output URL: ${url?.slice(0, 80)}...`)
      return { name: test.name, status: res.status, success: true, outputUrl: url }
    } else {
      console.log(`FAILED — ${text.slice(0, 300)}`)
      return { name: test.name, status: res.status, success: false, error: text.slice(0, 200) }
    }
  } catch (err) {
    console.log(`ERROR — ${err.message}`)
    return { name: test.name, status: 0, success: false, error: err.message }
  }
}

// Run sequentially to avoid rate limits
const results = []
for (const test of tests) {
  const result = await runTest(test)
  results.push(result)
  await new Promise(r => setTimeout(r, 2000))
}

console.log('\n\n=== SUMMARY ===')
for (const r of results) {
  console.log(`${r.success ? '✅' : '❌'} ${r.name} → ${r.status}`)
}
