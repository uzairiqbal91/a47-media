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
import { canCancel, STUCK_CANCEL_LINE } from '../cancel-control'
import { createPoller, type PollStep } from '../poller'
import {
  IMAGE_DEFAULTS,
  PICK_CONTEXT,
  PICK_MESSAGE,
  SAVE_CONTEXT,
  SAVE_MESSAGE,
  SAVED_NOTE,
  VIDEO_DEFAULTS,
  autoContinues,
  costLine,
  estimateArgs,
  generateArgs,
  quoteCents,
  readOpening,
  retryCents,
  type BrandArgs,
  type Opening,
  type PickerKind,
} from './picker-plan'

const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp'])
const POLL_MS = 3000
const POLL_MAX_MS = 15_000
const POLL_MAX = 120
let cancelling = false
let cancelNote = ''

type ToolResult = {
  content?: { type?: string; text?: string }[]
  structuredContent?: unknown
  _meta?: Record<string, unknown>
  isError?: boolean
}

type Picture = { id: string; title: string; data: string }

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
let kind: PickerKind = 'video'
let mode: Opening['mode'] = 'drop'
let imageCost = ''
let brand: BrandArgs = {}
let job: ContinueItem | null = null
let pictures: Picture[] = []
let nextCursor: string | null = null
let selectedId = ''
let dropped = false
let draft = ''
let cost = ''
let cents: number | null = null
let quoting = false
let quoteGen = 0
let listed = false
let loadingPage = false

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
    stuck: row.stuck === true,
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

function withoutId(text: string): string {
  const cleaned = text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned || 'Working.'
}

function chosen(): boolean {
  return Boolean(selectedId) || dropped
}

function progressLine(fallback: string): string {
  if (cancelNote) return cancelNote
  if (job?.status === 'failed') return 'That one failed. Try again.'
  if (job?.status === 'cancelled') return 'Cancelled.'
  if (job && job.stuck && canCancel(job.status, job.src)) return STUCK_CANCEL_LINE
  return fallback
}

async function cancelJob() {
  if (!job || cancelling || !canCancel(job.status, job.src)) return
  cancelling = true
  render()
  try {
    const result = await app.callServerTool({
      name: 'cancel_generation',
      arguments: { id: job.id },
    })
    cancelNote = textOf(result, 'That could not be cancelled. Try again.')
  } catch {
    cancelNote = 'That could not be cancelled. Try again.'
  }
  cancelling = false
  await poller.now()
}

function appendCancel(parent: HTMLElement) {
  if (!job || !canCancel(job.status, job.src)) return
  const button = document.createElement('button')
  button.type = 'button'
  button.id = 'cancel'
  button.textContent = cancelling ? 'Cancelling…' : 'Cancel'
  button.disabled = cancelling
  button.addEventListener('click', () => { void cancelJob() })
  parent.append(button)
}

function appendResult(parent: HTMLElement) {
  if (job?.src && job.type === 'video') {
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    video.src = job.src
    parent.append(video)
    return
  }
  if (job?.src && job.type === 'image') {
    const image = document.createElement('img')
    image.alt = ''
    image.src = job.src
    parent.append(image)
  }
  appendCancel(parent)
}

function filePicker(parent: HTMLElement) {
  const input = document.createElement('input')
  input.id = 'photo'
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'
  const choose = document.createElement('label')
  choose.className = 'choose'
  choose.textContent = busy ? 'Saving…' : 'Choose a photo'
  choose.append(input)
  parent.append(choose)
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) void upload(file)
  })
  parent.addEventListener('dragover', (event) => {
    event.preventDefault()
    parent.classList.add('over')
  })
  parent.addEventListener('dragleave', () => parent.classList.remove('over'))
  parent.addEventListener('drop', (event) => {
    event.preventDefault()
    parent.classList.remove('over')
    const file = event.dataTransfer?.files?.[0]
    if (file) void upload(file)
  })
}

function renderDrop() {
  if (!root) return
  root.replaceChildren()
  const drop = document.createElement('div')
  drop.className = 'drop'
  const title = document.createElement('h1')
  title.textContent = job?.src
    ? (job.type === 'image' ? 'Picture' : 'Video')
    : job
      ? (job.type === 'image' ? 'Making the picture' : 'Making the video')
      : saved
        ? 'Saved. Continuing.'
        : 'Add the photo'
  const line = document.createElement('p')
  line.className = saved ? 'saved' : 'muted'
  line.id = 'note'
  line.textContent = progressLine(note)
  drop.append(title, line)
  appendResult(drop)
  if (!saved && !job) filePicker(drop)
  root.append(drop)
}

function renderPick() {
  if (!root) return
  root.replaceChildren()
  const stack = document.createElement('div')
  stack.className = 'stack'
  if (job) {
    const drop = document.createElement('div')
    drop.className = 'drop'
    const title = document.createElement('h1')
    title.textContent = job.src
      ? (job.type === 'image' ? 'Picture' : 'Video')
      : (job.type === 'image' ? 'Making the picture' : 'Making the video')
    const line = document.createElement('p')
    line.id = 'note'
    line.className = 'muted'
    line.textContent = progressLine(job.src ? '' : note)
    drop.append(title, line)
    appendResult(drop)
    stack.append(drop)
    root.append(stack)
    return
  }
  const drop = document.createElement('div')
  drop.className = 'drop'
  const title = document.createElement('h1')
  title.textContent = 'Choose a picture'
  const line = document.createElement('p')
  line.id = 'note'
  line.className = 'muted'
  line.textContent = note
  drop.append(title, line)
  filePicker(drop)
  stack.append(drop)
  if (pictures.length > 0) {
    const grid = document.createElement('div')
    grid.className = 'grid'
    for (const picture of pictures) {
      const tile = document.createElement('button')
      tile.type = 'button'
      tile.className = picture.id === selectedId && !dropped ? 'tile on' : 'tile'
      tile.addEventListener('click', () => selectPicture(picture.id))
      if (picture.data) {
        const image = document.createElement('img')
        image.alt = picture.title
        image.src = `data:image/webp;base64,${picture.data}`
        tile.append(image)
      } else {
        const name = document.createElement('span')
        name.className = 'tile-name'
        name.textContent = picture.title
        tile.append(name)
      }
      grid.append(tile)
    }
    stack.append(grid)
  }
  if (nextCursor) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'more'
    more.id = 'more'
    more.textContent = 'More'
    more.disabled = busy
    more.addEventListener('click', () => { void loadPage(nextCursor ?? undefined) })
    stack.append(more)
  }
  if (chosen()) {
    const confirm = document.createElement('div')
    confirm.className = 'confirm'
    const area = document.createElement('textarea')
    area.id = 'prompt'
    area.value = draft
    area.addEventListener('input', () => { draft = area.value })
    const defaults = document.createElement('p')
    defaults.id = 'defaults'
    defaults.className = 'muted'
    defaults.textContent = kind === 'image' ? IMAGE_DEFAULTS : VIDEO_DEFAULTS
    const price = document.createElement('p')
    price.id = 'cost'
    price.textContent = cost
    const go = document.createElement('button')
    go.type = 'button'
    go.id = 'generate'
    go.textContent = busy ? 'Starting…' : 'Generate'
    go.disabled = !canGenerate()
    go.addEventListener('click', () => { void generate() })
    confirm.append(area, defaults, price, go)
    stack.append(confirm)
  }
  root.append(stack)
}

function canGenerate(): boolean {
  if (busy || quoting || job) return false
  if (!draft.trim() || !chosen()) return false
  if (kind === 'video' && cents == null) return false
  return true
}

function render() {
  if (mode === 'pick') renderPick()
  else renderDrop()
}

function remember(result: ToolResult) {
  const opening = readOpening(record(result.structuredContent))
  if (!opening) return
  requestToken = opening.token
  prompt = opening.prompt
  draft = opening.prompt
  kind = opening.kind
  mode = opening.mode
  imageCost = opening.imageCost
  brand = opening.brand
  if (opening.mode === 'pick') {
    note = 'Tap a picture, or drop a new one.'
    if (!listed) void loadPage()
  }
}

function picturesFrom(result: ToolResult, cursor?: string): void {
  const data = record(result.structuredContent)
  const media = record(result._meta?.['a47/media'])
  const names = Array.isArray(data?.titles) ? data.titles.filter((title): title is string => typeof title === 'string') : []
  const rows = Array.isArray(media?.items) ? media.items : []
  const page: Picture[] = []
  rows.forEach((item, index) => {
    const row = record(item)
    if (!row || typeof row.id !== 'string' || !row.id) return
    const thumb = record(row.thumbnail)
    page.push({
      id: row.id,
      title: names[index] || 'Picture',
      data: typeof thumb?.data === 'string' ? thumb.data : '',
    })
  })
  pictures = cursor ? [...pictures, ...page] : page
  nextCursor = typeof data?.nextCursor === 'string' ? data.nextCursor : null
}

async function loadPage(cursor?: string) {
  if (mode !== 'pick' || loadingPage) return
  loadingPage = true
  listed = true
  try {
    const result = await app.callServerTool({
      name: 'reference_image_page',
      arguments: cursor ? { cursor } : {},
    })
    if (result.isError) {
      note = withoutId(textOf(result, 'Pictures did not load. Try again.'))
      render()
      return
    }
    picturesFrom(result, cursor)
    if (!cursor && pictures.length === 0) note = 'No pictures yet. Drop one above.'
    render()
  } catch {
    if (!cursor) listed = false
    note = 'Pictures did not load. Try again.'
    render()
  } finally {
    loadingPage = false
  }
}

function selectPicture(id: string) {
  if (busy || job) return
  selectedId = id
  dropped = false
  void refreshQuote()
}

async function refreshQuote() {
  const gen = quoteGen + 1
  quoteGen = gen
  quoting = true
  cost = kind === 'image' ? imageCost : 'Checking the price.'
  cents = null
  render()
  if (kind === 'image') {
    quoting = false
    if (gen === quoteGen) render()
    return
  }
  const args = estimateArgs({ prompt: draft, imageId: selectedId, photoToken: requestToken, dropped })
  if (!args) {
    quoting = false
    cost = 'Pick a picture first.'
    render()
    return
  }
  try {
    const result = await app.callServerTool({ name: 'estimate_video_cost', arguments: args })
    if (gen !== quoteGen) return
    const text = textOf(result, '')
    cents = quoteCents(text)
    cost = result.isError || cents == null ? withoutId(text || 'That price did not load. Try again.') : costLine(text)
  } catch {
    if (gen !== quoteGen) return
    cost = 'That price did not load. Try again.'
    cents = null
  } finally {
    if (gen === quoteGen) {
      quoting = false
      render()
    }
  }
}

async function tellTheModel(context: string, message: string) {
  try {
    await app.updateModelContext({ content: [{ type: 'text', text: context }] })
    await app.sendMessage({ role: 'user', content: [{ type: 'text', text: message }] })
  } catch {
    if (!job) note = kind === 'save' ? SAVED_NOTE : 'Started. The chat can continue from this card.'
  }
}

async function generate() {
  if (!canGenerate()) return
  const args = generateArgs({
    kind,
    prompt: draft,
    cents,
    imageId: selectedId,
    photoToken: requestToken,
    dropped,
    brand,
  })
  if (!args) return
  busy = true
  cancelNote = ''
  note = kind === 'image' ? 'Making the picture.' : 'Making the video.'
  render()
  try {
    const name = kind === 'image' ? 'start_image' : 'start_video'
    let result = await app.callServerTool({ name, arguments: args })
    // ENG-2120: the price quote is a normal answer now. retryCents only answers for a new quote line, so a
    // started video (no quote line) never repeats.
    if (kind === 'video') {
      const next = retryCents(textOf(result, ''), cents)
      if (next != null) {
        cents = next
        const again = generateArgs({
          kind,
          prompt: draft,
          cents,
          imageId: selectedId,
          photoToken: requestToken,
          dropped,
          brand,
        })
        if (again) result = await app.callServerTool({ name, arguments: again })
      }
    }
    job = itemOf(result)
    if (!job) note = withoutId(textOf(result, 'That did not start. Try again.'))
    else note = job.src ? '' : 'Working.'
    render()
    if (job && running(job)) startPolling()
    if (job) await tellTheModel(PICK_CONTEXT, PICK_MESSAGE)
  } catch {
    if (!job) note = 'That did not start. Try again.'
  } finally {
    busy = false
    render()
  }
}

async function pollOnce(): Promise<PollStep> {
  if (!job) return 'done'
  try {
    const result = await app.callServerTool({
      name: 'generation_status',
      arguments: { id: job.id, type: job.type },
    })
    if (result.isError && textOf(result, '').includes('Too many')) return 'slow'
    const next = itemOf(result)
    if (next) job = next
  } catch {
    note = 'Still working.'
  }
  render()
  return job && running(job) ? 'again' : 'done'
}

const poller = createPoller(pollOnce, {
  baseMs: POLL_MS,
  maxMs: POLL_MAX_MS,
  maxPolls: POLL_MAX,
  onGiveUp: () => {
    note = 'Still working. Ask the chat to check on it later.'
    render()
  },
})

function startPolling() {
  poller.reset()
  poller.schedule()
}

async function upload(file: File) {
  if (busy || saved || job) return
  if (!requestToken || (kind !== 'save' && !prompt)) {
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
    if (kind === 'save') {
      saved = true
      note = SAVED_NOTE
      render()
      await tellTheModel(SAVE_CONTEXT, SAVE_MESSAGE)
      return
    }
    if (autoContinues(mode)) {
      saved = true
      note = 'Saved. Continuing.'
      render()
      try {
        const continuing = kind === 'image' ? 'image' : 'video'
        const started = await continueDroppedPhoto({ kind: continuing, prompt, token: requestToken, brand }, async (toolName, args) => {
          const result = await app.callServerTool({ name: toolName, arguments: args })
          return { isError: Boolean(result.isError), text: textOf(result, ''), item: itemOf(result) }
        })
        job = started.item
        if (!job) note = withoutId(started.text || 'Saved. Continuing.')
        else note = job.src ? '' : 'Working.'
        render()
        if (job && running(job)) startPolling()
        await tellTheModel(job ? CONTINUE_CONTEXT : CONTINUE_WAITING, job ? CONTINUE_MESSAGE : CONTINUE_WAITING)
      } catch {
        if (!job) note = 'Saved. The chat can continue from this drop.'
      }
      return
    }
    dropped = true
    selectedId = ''
    note = 'Saved. Check the price, then Generate.'
    render()
    await refreshQuote()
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
  poller.stop()
  return {}
}

render()
void app.connect().then(() => {
  applyHost(app.getHostContext())
  if (mode === 'pick' && !listed) void loadPage()
}).catch(() => {
  // The form is already on screen. A missing host bridge still leaves the drop zone.
})
