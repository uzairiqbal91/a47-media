/**
 * ENG-450 — how long does Seedream 5.0 Pro layer decomposition take on a real carousel slide,
 * and what comes back?
 *
 * This decides whether the layer editor can run inside one Vercel function invocation
 * (edit route `maxDuration = 300`, Seedream Pro client timeout 180s) or needs a queue-and-poll
 * pattern like the video crons. It also records what a decomposition actually returns for a
 * 1080x1350 slide: how many layers, what they are named, their bounding boxes and byte sizes.
 *
 * Costs one Seedream Pro layer-decomposition call per run. Downloads are written to --out
 * (default: ./.eng450-probe-out, gitignored by the leading dot rule) so the layers can be
 * inspected by eye.
 *
 * The probe is fail-closed: it requires staging credentials, an explicit image URL, and
 * --confirm-paid-probe. It never discovers or reads a production carousel automatically.
 *
 *   npx tsx scripts/eng450-seedream-layer-probe.ts <image-url> --confirm-paid-probe
 *   npx tsx scripts/eng450-seedream-layer-probe.ts --size=1K     # cheaper output tier (default auto)
 *   npx tsx scripts/eng450-seedream-layer-probe.ts --prompt="Separate the headline text, the person, and the background"
 */
import fs from 'node:fs'
import path from 'node:path'

const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'dola-seedream-5-0-pro-260628'
// Deliberately above the client's 180s and the edit route's 300s so we measure, not abort.
const PROBE_TIMEOUT_MS = 600_000

function loadEnv(): void {
  for (const file of ['.env.local', '.env']) {
    if (!fs.existsSync(file)) continue
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const i = line.indexOf('=')
      if (i < 0 || line.trim().startsWith('#')) continue
      const key = line.slice(0, i).trim()
      if (!process.env[key]) process.env[key] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    }
  }
}

function arg(name: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`))
  return hit?.slice(name.length + 3)
}

type Layer = {
  url?: string
  size?: string
  output_format?: string
  z_index?: number
  name?: string
  description?: string
  bounding_box?: { absolute?: number[]; normalized?: number[] }
}

async function main(): Promise<void> {
  loadEnv()
  if (!process.argv.includes('--confirm-paid-probe')) {
    throw new Error('Refusing paid provider call without --confirm-paid-probe')
  }
  const stagingUrl = process.env.NEXT_PUBLIC_SUPABASE_STAGING_URL || process.env.SUPABASE_STAGING_URL
  if (!stagingUrl || !stagingUrl.includes('tizwxetsanhgrwuzldim')) {
    throw new Error('Refusing probe: the ENG-450 staging Supabase project is not configured')
  }
  const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('No BytePlus key in env')

  const explicitUrl = process.argv.slice(2).find(a => a.startsWith('http'))
  if (!explicitUrl) throw new Error('Provide an explicit non-sensitive staging image URL')
  const source = { url: explicitUrl, variantId: '(explicit staging fixture)' }
  const size = arg('size') ?? 'auto'
  const prompt = arg('prompt')
  const outDir = arg('out') ?? '.eng450-probe-out'
  fs.mkdirSync(outDir, { recursive: true })

  const srcRes = await fetch(source.url)
  const srcBytes = Buffer.from(await srcRes.arrayBuffer())
  fs.writeFileSync(path.join(outDir, 'source.png'), srcBytes)
  console.log(`source slide: variant ${source.variantId}`)
  console.log(`  ${source.url}`)
  console.log(`  ${(srcBytes.length / 1024).toFixed(0)} KB, content-type ${srcRes.headers.get('content-type')}`)
  console.log(`size=${size}${prompt ? ` prompt="${prompt}"` : ' (no prompt: model picks the layers)'}\n`)

  const body = {
    model: MODEL,
    image: source.url,
    layer_decomposition: true,
    size,
    response_format: 'url',
    output_format: 'png',
    watermark: false,
    ...(prompt ? { prompt } : {}),
  }

  const started = Date.now()
  let res: Response
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    })
  } catch (error) {
    const secs = ((Date.now() - started) / 1000).toFixed(1)
    console.log(`REQUEST FAILED after ${secs}s: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  const apiSecs = (Date.now() - started) / 1000
  const text = await res.text()
  if (!res.ok) {
    console.log(`HTTP ${res.status} after ${apiSecs.toFixed(1)}s`)
    console.log(text.slice(0, 1000))
    process.exit(1)
  }
  const json = JSON.parse(text) as { data?: Layer[]; usage?: Record<string, unknown>; model?: string }
  fs.writeFileSync(path.join(outDir, 'response.json'), JSON.stringify(json, null, 2))

  const layers = json.data ?? []
  console.log(`API returned in ${apiSecs.toFixed(1)}s — model ${json.model}, ${layers.length} images (1 base + ${layers.length - 1} layers)`)
  console.log(`usage: ${JSON.stringify(json.usage)}\n`)

  const dlStarted = Date.now()
  let totalBytes = 0
  for (const layer of layers) {
    if (!layer.url) continue
    const r = await fetch(layer.url)
    const bytes = Buffer.from(await r.arrayBuffer())
    totalBytes += bytes.length
    const z = layer.z_index ?? 0
    const file = z === 0 ? 'base.png' : `layer-${String(z).padStart(2, '0')}.png`
    fs.writeFileSync(path.join(outDir, file), bytes)
    const bbox = layer.bounding_box?.absolute ? ` bbox=${JSON.stringify(layer.bounding_box.absolute)}` : ''
    console.log(`  z=${z} ${layer.size ?? '?'} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ${layer.name ?? 'base'}${bbox}`)
    if (layer.description) console.log(`       ${layer.description.slice(0, 140)}`)
  }
  const dlSecs = (Date.now() - dlStarted) / 1000
  console.log(`\ndownloads: ${(totalBytes / 1024 / 1024).toFixed(1)} MB in ${dlSecs.toFixed(1)}s`)
  console.log(`end to end: ${(apiSecs + dlSecs).toFixed(1)}s`)
  console.log(`\nversus limits: client Pro timeout 180s ${apiSecs > 180 ? 'EXCEEDED' : 'ok'}; edit route maxDuration 300s ${apiSecs + dlSecs > 300 ? 'EXCEEDED' : 'ok'}`)
  console.log(`outputs in ${outDir}/`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
