import {
  POST_IT_LOCAL_REEL_ID,
  POST_IT_LOCAL_SECOND_ID,
  POST_IT_LOCAL_STUB_TOKEN,
  POST_IT_LOCAL_WORKSPACE_ID,
  postItLocalStubEnabled,
  resetPostItLocalStub,
} from '@/lib/mcp/post-it-local-stub'

export const dynamic = 'force-dynamic'

/** Localhost page that runs the stubbed post_it flow in the browser. 404 everywhere else. */
export function GET(): Response {
  if (!postItLocalStubEnabled()) return new Response('Not found', { status: 404 })
  resetPostItLocalStub()
  return new Response(page(), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function page(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>post_it localhost proof</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font: 16px/1.45 system-ui, sans-serif; background: canvas; color: canvastext; }
  main { max-width: 820px; margin: 0 auto; padding: 24px; display: grid; gap: 16px; }
  h1 { font-size: 22px; margin: 0; }
  .note { color: graytext; margin: 0; }
  article { background: field; border: 1px solid color-mix(in srgb, canvastext 18%, transparent); border-radius: 12px; padding: 16px; display: grid; gap: 8px; }
  h2 { font-size: 15px; margin: 0; }
  .reply { font-size: 18px; margin: 0; word-break: break-word; }
  .meta { color: graytext; margin: 0; }
  pre { margin: 0; white-space: pre-wrap; word-break: break-word; background: color-mix(in srgb, canvastext 6%, canvas); padding: 10px; border-radius: 8px; font-size: 13px; }
  .fail { color: maroon; }
</style>
</head>
<body>
<main>
  <h1>post_it on localhost</h1>
  <p class="note">Instagram is stubbed. No vendor call. No usage. Seeded posts only.</p>
  <div id="steps"><p class="note">Running the flow…</p></div>
</main>
<script>
const TOKEN = ${JSON.stringify(POST_IT_LOCAL_STUB_TOKEN)}
const WS = ${JSON.stringify(POST_IT_LOCAL_WORKSPACE_ID)}
const REEL = ${JSON.stringify(POST_IT_LOCAL_REEL_ID)}
const SECOND = ${JSON.stringify(POST_IT_LOCAL_SECOND_ID)}

function parseRpc(raw) {
  const dataLines = raw.split('\\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter((line) => line && line !== '[DONE]')
  const jsonLine = dataLines.at(-1) || raw
  return JSON.parse(jsonLine)
}

async function call(name, args) {
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer ' + TOKEN,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  const raw = await res.text()
  const payload = parseRpc(raw)
  const result = payload.result || {}
  const text = (result.content || []).map((part) => part.text || '').join('\\n')
  return {
    text,
    card: result.structuredContent || null,
    publishes: res.headers.get('x-post-it-stub-publishes'),
    error: payload.error ? payload.error.message : '',
  }
}

function cardLines(card) {
  if (!card) return 'No card.'
  return [
    'brand: ' + (card.brandName || ''),
    'caption: ' + (card.caption || ''),
    'postedToday: ' + card.postedToday,
    'dailyCap: ' + card.dailyCap,
  ].join('\\n')
}

function block(title, step) {
  const article = document.createElement('article')
  const heading = document.createElement('h2')
  heading.textContent = title
  const reply = document.createElement('p')
  reply.className = 'reply' + (String(step.text).startsWith('Failed') ? ' fail' : '')
  reply.textContent = step.error || step.text || '(empty)'
  const fields = document.createElement('pre')
  fields.textContent = cardLines(step.card) + '\\nstub publishes: ' + step.publishes
  article.append(heading, reply, fields)
  return article
}

async function run() {
  const root = document.getElementById('steps')
  root.replaceChildren()
  const steps = [
    ['1. Preview', () => call('post_it', { post_id: REEL, workspace_id: WS })],
  ]
  const preview = await steps[0][1]()
  root.append(block('1. Preview', preview))
  const approvalId = preview.card && preview.card.approvalId
  const confirmed = await call('post_it', { post_id: REEL, workspace_id: WS, confirm: true, approval_id: approvalId })
  root.append(block('2. Confirm', confirmed))
  const status = await call('get_post_status', { approval_id: approvalId, workspace_id: WS })
  root.append(block('3. Status', status))
  const again = await call('post_it', { post_id: REEL, workspace_id: WS, confirm: true, approval_id: approvalId })
  root.append(block('4. Confirm the same approval again', again))
  const secondPreview = await call('post_it', { post_id: SECOND, workspace_id: WS })
  const gap = await call('post_it', { post_id: SECOND, workspace_id: WS, confirm: true, approval_id: secondPreview.card && secondPreview.card.approvalId })
  root.append(block('5. Second post inside 3 hours', gap))
}

run().catch((error) => {
  document.getElementById('steps').textContent = String(error)
})
</script>
</body>
</html>`
}
