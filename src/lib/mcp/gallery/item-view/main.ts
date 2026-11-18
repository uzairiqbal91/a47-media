import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps'
import { canCancel, STUCK_CANCEL_LINE } from '../cancel-control'
import { createPoller, type PollStep } from '../poller'

type MediaType = 'image' | 'video' | 'voice'
type Phase = 'failed' | 'ready' | 'running'

type ViewItem = {
  id: string
  type: MediaType
  status: string
  title: string
  src?: string
  poster?: string
  openUrl?: string
  saveTried: boolean
  stuck?: boolean
}

type ToolResult = {
  content?: { type?: string; text?: string }[]
  _meta?: Record<string, unknown>
  isError?: boolean
}

const POLL_MS = 3000
const POLL_MAX_MS = 15_000
const POLL_MAX = 120
const STALLED_NOTE = 'Still working. Ask the chat to check on it later.'
const root = document.getElementById('root')
const app = new App(
  { name: 'A47 media item', version: '1' },
  { availableDisplayModes: ['inline'] },
  { autoResize: true },
)

let item: ViewItem | null = null
let note = 'Starting...'
let cancelling = false
let cancelNote = ''
let stalledNote = ''

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function isType(value: unknown): value is MediaType {
  return value === 'image' || value === 'video' || value === 'voice'
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4000) return undefined
  try {
    const url = new URL(value)
    if (url.username || url.password) return undefined
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
      return url.toString()
    }
  } catch {
    return undefined
  }
  return undefined
}

function libraryUrl(value: unknown): string | undefined {
  const url = httpUrl(value)
  if (!url) return undefined
  try {
    if (new URL(url).pathname !== '/dashboard/library') return undefined
    return url
  } catch {
    return undefined
  }
}

function phaseOf(status: string): Phase {
  switch (status) {
    case 'failed':
    case 'cancelled':
      return 'failed'
    case 'completed':
    case 'ready':
      return 'ready'
    default:
      return 'running'
  }
}

function statusLine(current: ViewItem): string | null {
  const phase = phaseOf(current.status)
  if (current.status === 'cancelled') return 'Cancelled'
  if (phase === 'failed') return 'Failed'
  if (phase === 'running' && current.stuck) return STUCK_CANCEL_LINE
  if (phase === 'running') return 'Processing'
  if (!current.src) return current.saveTried ? (current.type === 'video' ? 'File link expired' : 'Not ready.') : 'Saving the file'
  return null
}

function parseItem(result: ToolResult): ViewItem | null {
  const row = record(result._meta?.['a47/item'])
  if (!row || typeof row.id !== 'string' || !isType(row.type)) return null
  return {
    id: row.id,
    type: row.type,
    status: textOf(row.status) || 'processing',
    title: textOf(row.title) || 'Untitled',
    src: httpUrl(row.src),
    poster: httpUrl(row.poster),
    openUrl: libraryUrl(row.openUrl),
    saveTried: item?.id === row.id ? item.saveTried : false,
    stuck: row.stuck === true,
  }
}

function resultText(result: ToolResult): string {
  return result.content?.find((part) => part.type === 'text')?.text || 'Could not load this file.'
}

function wave(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 64 64')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('wave')
  for (const [index, height] of [16, 28, 40, 22, 34, 18].entries()) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', String(8 + index * 9))
    rect.setAttribute('y', String((64 - height) / 2))
    rect.setAttribute('width', '5')
    rect.setAttribute('height', String(height))
    rect.setAttribute('rx', '2')
    rect.setAttribute('fill', 'currentColor')
    svg.append(rect)
  }
  return svg
}

function player(current: ViewItem): HTMLElement {
  const stage = document.createElement('div')
  stage.className = 'stage'
  const waiting = statusLine(current)
  if (waiting || !current.src) {
    if (current.poster && current.type === 'video') {
      const image = document.createElement('img')
      image.alt = current.title
      image.src = current.poster
      stage.append(image)
    } else if (current.type === 'voice') {
      stage.append(wave())
    }
    return stage
  }
  if (current.type === 'video') {
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    if (current.poster) video.poster = current.poster
    video.src = current.src
    video.addEventListener('error', () => { void refreshOnce() })
    stage.append(video)
    return stage
  }
  if (current.type === 'voice') {
    stage.append(wave())
    const audio = document.createElement('audio')
    audio.controls = true
    audio.src = current.src
    audio.addEventListener('error', () => { void refreshOnce() })
    stage.append(audio)
    return stage
  }
  const image = document.createElement('img')
  image.alt = current.title
  image.src = current.src
  image.addEventListener('error', () => { void refreshOnce() })
  stage.append(image)
  return stage
}

function render() {
  if (!root) return
  root.replaceChildren()
  if (!item) {
    const message = document.createElement('p')
    message.className = 'status'
    message.textContent = note
    root.append(message)
    return
  }
  const title = document.createElement('h2')
  title.className = 'title'
  title.textContent = item.title
  root.append(title, player(item))
  const state = statusLine(item)
  const failedOpen = item.saveTried && note === 'This file could not be opened here.'
  if (state || failedOpen) {
    const message = document.createElement('p')
    message.className = 'status'
    message.textContent = failedOpen ? note : state
    root.append(message)
  }
  if (stalledNote) {
    const stalled = document.createElement('p')
    stalled.className = 'status'
    stalled.textContent = stalledNote
    root.append(stalled)
  }
  if (cancelNote && cancelNote !== state) {
    const reply = document.createElement('p')
    reply.className = 'status'
    reply.textContent = cancelNote
    root.append(reply)
  }
  const actions = document.createElement('div')
  actions.className = 'actions'
  let showedAction = false
  if (canCancel(item.status, item.src)) {
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = cancelling ? 'Cancelling…' : 'Cancel'
    cancel.disabled = cancelling
    cancel.addEventListener('click', () => { void cancelThis() })
    actions.append(cancel)
    showedAction = true
  }
  if (item.openUrl) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Open in app'
    button.addEventListener('click', () => { void app.openLink({ url: item?.openUrl ?? '' }) })
    actions.append(button)
    showedAction = true
  }
  if (showedAction) root.append(actions)
}

async function cancelThis() {
  if (!item || cancelling || !canCancel(item.status, item.src)) return
  cancelling = true
  render()
  try {
    const result = await app.callServerTool({
      name: 'cancel_generation',
      arguments: { id: item.id },
    })
    cancelNote = resultText(result)
  } catch {
    cancelNote = 'That could not be cancelled. Try again.'
  }
  cancelling = false
  await poller.now()
}

function shouldPoll(current: ViewItem): boolean {
  const phase = phaseOf(current.status)
  if (phase === 'failed') return false
  if (phase === 'running') return true
  return !current.src && !current.saveTried
}

function schedule() {
  poller.reset()
  if (item && shouldPoll(item)) poller.schedule()
}

async function refreshOnce() {
  if (!item || item.saveTried) {
    if (item) item.saveTried = true
    note = 'This file could not be opened here.'
    render()
    return
  }
  item.saveTried = true
  await poller.now()
}

async function pollOnce(): Promise<PollStep> {
  stalledNote = ''
  if (!item) return 'done'
  const current = item
  if (phaseOf(current.status) === 'ready' && !current.src) current.saveTried = true
  try {
    const result = await app.callServerTool({
      name: 'generation_status',
      arguments: { id: current.id, type: current.type },
    })
    if (result.isError) {
      const text = resultText(result)
      if (text.includes('Too many')) return 'slow'
      if (item !== current) return 'done'
      note = text
      item = null
      render()
      return 'done'
    }
    if (item !== current) return 'done'
    const next = parseItem(result)
    if (next) {
      next.saveTried = current.saveTried
      item = next
    }
  } catch {
    note = 'Could not check this file.'
  }
  render()
  return item && shouldPoll(item) ? 'again' : 'done'
}

const poller = createPoller(pollOnce, {
  baseMs: POLL_MS,
  maxMs: POLL_MAX_MS,
  maxPolls: POLL_MAX,
  onGiveUp: () => {
    stalledNote = STALLED_NOTE
    render()
  },
})

function applyHost(ctx: McpUiHostContext | undefined) {
  if (!ctx) return
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
}

app.ontoolresult = (result) => {
  poller.reset()
  cancelNote = ''
  if (result.isError) {
    item = null
    note = resultText(result)
    render()
    return
  }
  item = parseItem(result)
  if (!item) note = resultText(result)
  render()
  schedule()
}

app.ontoolcancelled = () => {
  poller.reset()
  if (!item) note = 'Stopped.'
  render()
}

app.onhostcontextchanged = (ctx) => {
  applyHost(ctx)
}

app.onteardown = async () => {
  poller.stop()
  return {}
}

void app.connect().then(() => {
  applyHost(app.getHostContext())
  render()
})
