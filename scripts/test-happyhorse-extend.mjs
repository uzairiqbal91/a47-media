// Probe HappyHorse Video Extend on DashScope BEFORE wiring it in.
// Tries candidate model ids × input shapes; prints which the API accepts.
//   node scripts/test-happyhorse-extend.mjs submit
//   node scripts/test-happyhorse-extend.mjs poll <taskId>
import fs from 'node:fs'
import path from 'node:path'

const env = Object.fromEntries(
  fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8')
    .split('\n').filter(l => l.includes('=') && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] })
)
const KEY = env.DASHSCOPE_API_KEY
const BASE = 'https://dashscope-intl.aliyuncs.com/api/v1'
// a real completed Story Studio clip (Supabase, permanent)
const VIDEO = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai_videos/f4331081-3aae-46c4-b03d-1601e1ea2299/8104ca61-c0dc-4d65-9cc6-6fa64d57d750.mp4'
const PROMPT = 'Continue the shot seamlessly: the same scene keeps moving, camera holds, motion flows on naturally.'
const PARAMS = { resolution: '720P', duration: 5, watermark: false }

const MODELS = ['happyhorse-1.0-video-edit', 'happyhorse-1.0-video-extend', 'happyhorse-1.0-extend']
// input-shape candidates per model
const shapes = (v) => ([
  { tag: 'video_url',        input: { video_url: v, prompt: PROMPT } },
  { tag: 'video',           input: { video: v, prompt: PROMPT } },
  { tag: 'media[video]',    input: { prompt: PROMPT, media: [{ type: 'video', url: v, name: 'src.mp4' }] } },
])

async function submit(model, input) {
  const res = await fetch(`${BASE}/services/aigc/video-generation/video-synthesis`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' },
    body: JSON.stringify({ model, input, parameters: PARAMS }),
  })
  return { status: res.status, txt: await res.text() }
}
async function poll(taskId) {
  const res = await fetch(`${BASE}/tasks/${taskId}`, { headers: { Authorization: `Bearer ${KEY}` } })
  return res.json()
}

const cmd = process.argv[2]
if (cmd === 'submit') {
  for (const model of MODELS) {
    for (const s of shapes(VIDEO)) {
      const r = await submit(model, s.input)
      let p; try { p = JSON.parse(r.txt) } catch { p = r.txt }
      const taskId = p?.output?.task_id
      const code = p?.code || p?.message || p?.output?.task_status
      console.log(`[${model} | ${s.tag}] HTTP ${r.status}` + (taskId ? ` ✅ task_id=${taskId}` : ` ❌ ${code ?? ''}`))
      if (taskId) console.log('   ', JSON.stringify(p).slice(0, 200))
    }
  }
} else if (cmd === 'poll') {
  console.log(JSON.stringify(await poll(process.argv[3]), null, 2).slice(0, 900))
} else if (cmd === 'pollall') {
  const ids = process.argv.slice(3)
  const done = {}
  for (let i = 0; i < 40 && Object.keys(done).length < ids.length; i++) {
    for (const id of ids) {
      if (done[id]) continue
      const d = await poll(id)
      const st = d?.output?.task_status
      if (st === 'SUCCEEDED' || st === 'FAILED') {
        done[id] = true
        console.log(`${id} → ${st}` + (d?.output?.video_url ? `  ${d.output.video_url}` : `  ${d?.output?.message || d?.output?.code || ''}`))
      }
    }
    if (Object.keys(done).length < ids.length) await new Promise(r => setTimeout(r, 8000))
  }
} else {
  console.log('usage: submit | poll <taskId> | pollall <id...>')
}
