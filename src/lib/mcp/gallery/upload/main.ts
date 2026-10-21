import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps'
import {
  CONTINUE_CONTEXT,
  CONTINUE_MESSAGE,
  CONTINUE_WAITING,
  continueDroppedPhoto,
  type ContinueItem,
} from '../../chat-photo-continue'

const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp'])
const POLL_MS = 3000

type ToolResult = {
  content?: { type?: string; text?: string }[]
  structuredContent?: unknown
  _meta?: Record<string, unknown>
  isError?: boolean
}

type Kind = 'video' | 'image'

const root = document.getElementById('root')
const app = new App(
  { name: 'A47 chat photo', version: '1' },
  { availableDisplayModes: ['inline'] },
  { autoResize: true },
)

let note = 'Drop the photo once.'
let busy = false
let saved = false
let requestToken = ''
let prompt = ''
let kind: Kind = 'video'
let job: ContinueItem | null = null
let timer = 0

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function textOf(result: ToolResult, fallback: string): string {
  return result.content?.find((part) => part.type === 'text')?.text || fallback
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString()
  } catch {
    return undefined
  }
  return undefined
}

function itemOf(result: ToolResult): ContinueItem | null {
  const row = record(result._meta?.['a47/item'])
  if (!row || typeof row.id !== 'string' || typeof row.type !== 'string') return null
  return {
    id: row.id,
    type: row.type,
    status: typeof row.status === 'string' ? row.status : 'processing',
    title: typeof row.title === 'string' ? row.title : '',
    src: httpUrl(row.src),
  }
}

function running(current: ContinueItem): boolean {
  if (current.status === 'failed' || current.status === 'cancelled') return false
  if (current.src && (current.status === 'ready' || current.status === 'completed')) return false
  return true
}

function applyHost(ctx: McpUiHostContext | undefined) {
  if (!ctx) return
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
}

function render() {
  if (!root) return
  root.replaceChildren()
  const drop = document.createElement('div')
  drop.className = 'drop'
  const title = document.createElement('h1')
  title.textContent = job ? (job.type === 'image' ? 'Making the picture' : 'Making the video') : saved ? 'Saved. Continuing.' : 'Add the photo'
  const line = document.createElement('p')
  line.className = saved ? 'saved' : 'muted'
  line.id = 'note'
  line.textContent = job?.status === 'failed' ? 'That one failed. Try again.' : note
  drop.append(title, line)
  if (job?.src && job.type === 'video') {
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    video.src = job.src
    drop.append(video)
  } else if (job?.src && job.type === 'image') {
    const image = document.createElement('img')
    image.alt = ''
    image.src = job.src
    drop.append(image)
  }
  if (!saved) {
    const input = document.createElement('input')
    input.id = 'photo'
    input.type = 'file'
    input.accept = 'image/jpeg,image/png,image/webp'
    const choose = document.createElement('label')
    choose.className = 'choose'
    choose.textContent = busy ? 'Saving…' : 'Choose a photo'
    choose.append(input)
    drop.append(choose)
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) void upload(file)
    })
    drop.addEventListener('dragover', (event) => {
      event.preventDefault()
      drop.classList.add('over')
    })
    drop.addEventListener('dragleave', () => drop.classList.remove('over'))
    drop.addEventListener('drop', (event) => {
      event.preventDefault()
      drop.classList.remove('over')
      const file = event.dataTransfer?.files?.[0]
      if (file) void upload(file)
    })
  }
  root.append(drop)
}

function withoutId(text: string): string {
  const cleaned = text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned || 'Working.'
}

function remember(result: ToolResult) {
  const data = record(result.structuredContent)
  if (!data || typeof data.token !== 'string' || typeof data.prompt !== 'string') return
  if (data.kind !== 'video' && data.kind !== 'image') return
  requestToken = data.token
  prompt = data.prompt
  kind = data.kind
}

async function poll() {
  if (!job) return
  try {
    const result = await app.callServerTool({
      name: 'generation_status',
      arguments: { id: job.id, type: job.type },
    })
    const next = itemOf(result)
    if (next) job = next
  } catch {
    note = 'Still working.'
  }
  render()
  if (job && running(job)) timer = window.setTimeout(() => { void poll() }, POLL_MS)
}

async function upload(file: File) {
  if (busy || saved) return
  if (!requestToken || !prompt) {
    note = 'Open this card from the chat again.'
    render()
    return
  }
  if (!ALLOWED.has(file.type)) {
    note = 'Use a JPEG, PNG, or WebP.'
    render()
    return
  }
  if (file.size <= 0 || file.size > MAX_BYTES) {
    note = 'Use a photo of 10 MB or smaller.'
    render()
    return
  }
  busy = true
  note = 'Saving the photo.'
  render()
  try {
    const prepared = await app.callServerTool({
      name: 'prepare_chat_photo_upload',
      arguments: { requestToken, contentType: file.type, fileSize: file.size },
    })
    const prep = record(prepared.structuredContent)
    const signedUrl = typeof prep?.signedUrl === 'string' ? prep.signedUrl : ''
    const uploadToken = typeof prep?.token === 'string' ? prep.token : ''
    const contentType = typeof prep?.contentType === 'string' ? prep.contentType : file.type
    if (prepared.isError || !signedUrl || !uploadToken) {
      note = textOf(prepared, 'That photo could not be saved. Try again.')
      return
    }
    const put = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'content-type': contentType, 'x-upsert': 'false' },
      body: file,
    })
    if (!put.ok) {
      note = 'That photo could not be saved. Try again.'
      return
    }
    const finished = await app.callServerTool({
      name: 'finish_chat_photo_upload',
      arguments: { token: uploadToken },
    })
    if (finished.isError) {
      note = textOf(finished, 'That photo could not be saved. Try again.')
      return
    }
    saved = true
    note = 'Saved. Continuing.'
    render()
    try {
      const started = await continueDroppedPhoto({ kind, prompt, token: requestToken }, async (name, args) => {
        const result = await app.callServerTool({ name, arguments: args })
        return { isError: Boolean(result.isError), text: textOf(result, ''), item: itemOf(result) }
      })
      job = started.item
      if (!job) note = withoutId(started.text || 'Saved. Continuing.')
      else note = job.src ? '' : 'Working.'
      render()
      if (job && running(job)) timer = window.setTimeout(() => { void poll() }, POLL_MS)
      await app.updateModelContext({
        content: [{ type: 'text', text: job ? CONTINUE_CONTEXT : CONTINUE_WAITING }],
      })
      await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: job ? CONTINUE_MESSAGE : CONTINUE_WAITING }],
      })
    } catch {
      if (!job) note = 'Saved. The chat can continue from this drop.'
    }
  } catch {
    note = 'That photo could not be saved. Try again.'
  } finally {
    busy = false
    render()
  }
}

app.ontoolresult = (result) => {
  remember(result)
}
app.onhostcontextchanged = (ctx) => applyHost(ctx)
app.onteardown = async () => {
  window.clearTimeout(timer)
  return {}
}

render()
void app.connect().then(() => applyHost(app.getHostContext())).catch(() => {
  // The form is already on screen. A missing host bridge still leaves the drop zone.
})
