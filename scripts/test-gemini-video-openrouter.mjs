// U1 validation spike (plan 2026-07-22-005): prove a Gemini `video_url` call works through
// OpenRouter with an ENFORCEABLE AI-Studio-vs-Vertex provider pin, before U2–U4 build on it.
//
//   node scripts/test-gemini-video-openrouter.mjs            # all legs
//   node scripts/test-gemini-video-openrouter.mjs youtube    # leg A only
//   node scripts/test-gemini-video-openrouter.mjs base64     # leg B only
//   node scripts/test-gemini-video-openrouter.mjs negative   # wrong-pin controls only
//
// Legs:
//   A  youtube-ai-studio   public YouTube URL  + provider.only=['google-ai-studio']  → expect PASS
//   B  base64-vertex       tiny base64 MP4     + provider.only=['google-vertex']     → expect PASS
//   C  youtube-vertex      public YouTube URL  + provider.only=['google-vertex']     → expect FAIL (Vertex rejects video URLs)
//   D  base64-ai-studio    tiny base64 MP4     + provider.only=['google-ai-studio']  → docs claim FAIL; empirically PASSES at 15KB (2026-07-22)
//
// Model: google/gemini-2.0-flash-001 is endpoint-DEAD on OpenRouter (0 providers as of 2026-07-22 —
// same failure class as the deprecated Grok pin). It was ALSO the GEMINI_FLASH_MODEL pin until
// 2026-08-05, when a re-probe showed the 404 is not video-specific — it is every modality — and
// that constant moved to google/gemini-2.5-flash too. The probe defaults to the same 2.5 Flash,
// the live Flash served by BOTH google-ai-studio and google-vertex with video input.
// Override via GEMINI_VIDEO_MODEL.
//
// Env: reads OPENROUTER_API_KEY from ./.env.local (run from the project root) or process.env.
// The base64 fixture is generated with ffmpeg (testsrc2, 2s, 320x240) into the OS temp dir.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execSync } from 'node:child_process'

function loadKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY
  const envPath = path.join(process.cwd(), '.env.local')
  if (!fs.existsSync(envPath)) return undefined
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    if (!line.includes('=') || line.trim().startsWith('#')) continue
    const i = line.indexOf('=')
    if (line.slice(0, i).trim() === 'OPENROUTER_API_KEY') {
      return line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    }
  }
  return undefined
}

const KEY = loadKey()
if (!KEY) {
  console.error('❌ OPENROUTER_API_KEY not found (process.env or ./.env.local)')
  process.exit(2)
}

const MODEL = process.env.GEMINI_VIDEO_MODEL || 'google/gemini-2.5-flash'
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw' // "Me at the zoo", 19s, public since 2005
const API = 'https://openrouter.ai/api/v1/chat/completions'
const TIMEOUT_MS = 240_000 // video ingestion is slow; the YouTube leg is fetched+processed server-side

const PROMPT =
  'Watch this video and answer in under 80 words: what is literally on screen, and what (if anything) is said? ' +
  'If you cannot actually see video content, say exactly: NO VIDEO CONTENT.'

// Leg B uses a clip with text burned in — asking for the exact overlay text is an OBJECTIVE
// ingestion check (a model that received no video cannot know it), stronger than a description.
const OVERLAY_TEXT = 'A47 PROBE 123'
const PROMPT_B64 =
  'What exact text is overlaid on this video? Reply with ONLY that text, nothing else. ' +
  'If you cannot actually see video content, say exactly: NO VIDEO CONTENT.'

/** Deterministic small MP4 (3s, 640x360) with the overlay text rendered frame-by-frame via
 *  python3+PIL and assembled by ffmpeg — no committed binary fixture, no drawtext filter needed
 *  (homebrew ffmpeg ships without libfreetype). */
function makeTinyClip() {
  const p = path.join(os.tmpdir(), 'u1-probe-clip.mp4')
  if (fs.existsSync(p) && fs.statSync(p).size > 10_000) return p
  const framesDir = path.join(os.tmpdir(), 'u1-probe-frames')
  fs.rmSync(framesDir, { recursive: true, force: true })
  fs.mkdirSync(framesDir, { recursive: true })
  const py = `
from PIL import Image, ImageDraw, ImageFont
import os
d = ${JSON.stringify(framesDir)}
font = None
for f in ['/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
    if os.path.exists(f):
        font = ImageFont.truetype(f, 56); break
for i in range(30):
    img = Image.new('RGB', (640, 360), (30 + i * 6 % 200, 60, 120))
    dr = ImageDraw.Draw(img)
    dr.rectangle([40 + i * 18, 260, 120 + i * 18, 340], fill=(220, 120, 40))
    dr.text((90, 130), ${JSON.stringify(OVERLAY_TEXT)}, fill=(255, 255, 255), font=font)
    img.save(os.path.join(d, f'f{i:03d}.png'))
`
  try {
    execSync('python3 -', { input: py, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch {
    console.error('❌ python3+PIL failed to render probe frames — install pillow (`pip3 install pillow`)')
    process.exit(2)
  }
  try {
    execSync(
      `ffmpeg -y -framerate 10 -i "${path.join(framesDir, 'f%03d.png')}" ` +
      `-pix_fmt yuv420p -c:v libx264 -crf 30 "${p}"`,
      { stdio: 'pipe' }
    )
  } catch {
    console.error('❌ ffmpeg failed to assemble the tiny clip fixture — install ffmpeg or pre-create', p)
    process.exit(2)
  }
  fs.rmSync(framesDir, { recursive: true, force: true })
  return p
}

async function callVideo({ tag, videoUrl, only, expectPass, prompt = PROMPT }) {
  const payload = {
    model: MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'video_url', video_url: { url: videoUrl } },
        ],
      },
    ],
    provider: { only, allow_fallbacks: false },
    max_tokens: 400,
    stream: false,
  }
  const sizeNote = videoUrl.startsWith('data:') ? `base64 ${(videoUrl.length / 1024).toFixed(0)}KB` : videoUrl
  console.log(`\n▶ [${tag}] model=${MODEL} only=${JSON.stringify(only)} src=${sizeNote}`)
  let res, text
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
        'X-Title': 'Publisher Lens U1 Spike',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    text = await res.text()
  } catch (e) {
    console.log(`   ❌ NETWORK/TIMEOUT: ${e.message}`)
    return { tag, ok: false, expectPass }
  }

  let data
  try { data = JSON.parse(text) } catch { data = { raw: text } }

  const servedBy = data.provider || '(no provider field)'
  const content = data.choices?.[0]?.message?.content
  const contentStr = typeof content === 'string' ? content : JSON.stringify(content || '')
  const errMsg = data.error ? (typeof data.error === 'string' ? data.error : data.error.message || JSON.stringify(data.error)) : null

  if (res.ok && contentStr && !errMsg) {
    const sawVideo = !/NO VIDEO CONTENT/.test(contentStr)
    const readOverlay = contentStr.includes(OVERLAY_TEXT)
    console.log(`   ✅ HTTP ${res.status} · served-by=${servedBy} · actually-saw-video=${sawVideo}` +
      (prompt === PROMPT_B64 ? ` · read-overlay-text=${readOverlay}` : ''))
    console.log(`   ↳ ${contentStr.slice(0, 280).replace(/\n/g, ' ')}`)
    return { tag, ok: true, sawVideo, readOverlay: prompt === PROMPT_B64 ? readOverlay : undefined, servedBy, expectPass }
  }

  console.log(`   ❌ HTTP ${res.status} · served-by=${servedBy}`)
  console.log(`   ↳ ${(errMsg || text).slice(0, 400).replace(/\n/g, ' ')}`)
  return { tag, ok: false, error: (errMsg || text).slice(0, 400), expectPass }
}

const cmd = process.argv[2] || 'all'
const results = []

const clipDataUrl = () => {
  const p = makeTinyClip()
  return `data:video/mp4;base64,${fs.readFileSync(p).toString('base64')}`
}

if (cmd === 'all' || cmd === 'youtube') {
  results.push(await callVideo({
    tag: 'A youtube-ai-studio',
    videoUrl: YOUTUBE_URL,
    only: ['google-ai-studio'],
    expectPass: true,
  }))
}
if (cmd === 'all' || cmd === 'base64') {
  results.push(await callVideo({
    tag: 'B base64-vertex',
    videoUrl: clipDataUrl(),
    only: ['google-vertex'],
    expectPass: true,
    prompt: PROMPT_B64,
  }))
}
if (cmd === 'all' || cmd === 'negative') {
  results.push(await callVideo({
    tag: 'C youtube-vertex (wrong pin)',
    videoUrl: YOUTUBE_URL,
    only: ['google-vertex'],
    expectPass: false,
  }))
  results.push(await callVideo({
    tag: 'D base64-ai-studio (docs-claim-reject)',
    videoUrl: clipDataUrl(),
    only: ['google-ai-studio'],
    expectPass: true, // docs say AI Studio only takes YouTube links; the live probe disproves it at 15KB
    prompt: PROMPT_B64,
  }))
}

console.log('\n────────────────────────────────────────')
let go = true
for (const r of results) {
  // A primary leg only counts if the model demonstrably ingested video (no NO-VIDEO marker;
  // leg B additionally requires reading the burned-in overlay text).
  const ingested = r.ok && r.sawVideo !== false && (r.readOverlay !== false)
  const asExpected = r.expectPass ? ingested : !r.ok
  if (r.expectPass && !ingested) go = false
  console.log(`${asExpected ? '✅' : '⚠️ '} ${r.tag}: ${r.ok ? 'PASS' : 'FAIL'} (expected ${r.expectPass ? 'PASS + real ingestion' : 'FAIL'})`)
}
console.log(`\nVERDICT: ${go ? 'GO — both primary legs returned real video descriptions' : 'NO-GO — degrade plan to transcript-only (Apify)'}`)
process.exit(go ? 0 : 1)
