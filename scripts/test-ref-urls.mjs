const API_KEY = '731266fc-3af3-416b-9601-288861183617'
const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'seedream-5-0-260128'

const REF1 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861797767.jpg'
const REF2 = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai-generated-images/f4331081-3aae-46c4-b03d-1601e1ea2299/ref_1774861812715.jpg'

const PROMPT = 'woman wearing red headphones at a conference'

console.log('=== REFERENCE IMAGES ===')
console.log(`REF1: ${REF1}`)
console.log(`REF2: ${REF2}`)

const tests = [
  { name: 'image_urls [array]', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image_urls: [REF1, REF2] } },
  { name: 'image [array]', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: [REF1, REF2] } },
  { name: 'image (single)', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false, image: REF1 } },
  { name: 'no reference', body: { model: MODEL, prompt: PROMPT, size: '2K', response_format: 'url', stream: false, watermark: false } },
]

console.log('\n=== OUTPUT URLS ===')
for (const test of tests) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(test.body),
  })
  const data = await res.json()
  const url = data?.data?.[0]?.url
  console.log(`\n${test.name}:`)
  console.log(url || 'FAILED')
  await new Promise(r => setTimeout(r, 2000))
}
