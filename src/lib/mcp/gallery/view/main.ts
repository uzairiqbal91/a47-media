import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps'

type MediaType = 'image' | 'video' | 'voice'

type ViewItem = {
  id: string
  type: MediaType
  title: string
  status: string
  createdAt: string
  thumb?: string
  src?: string
  poster?: string
  expiresAt?: string
  openUrl?: string
  refreshTried: boolean
  broken: boolean
}

type ToolResult = {
  content?: { type?: string; text?: string }[]
  structuredContent?: unknown
  _meta?: Record<string, unknown>
  isError?: boolean
}

const root = document.getElementById('root')
const app = new App(
  { name: 'A47 media gallery', version: '1' },
  { availableDisplayModes: ['inline'] },
  { autoResize: true },
)

let items: ViewItem[] = []
let nextCursor: string | null = null
let filterType: string | undefined
let filterLimit: number | undefined
let selectedId: string | null = null
let busy = false
let note = ''
let sawResult = false

function isType(value: unknown): value is MediaType {
  return value === 'image' || value === 'video' || value === 'voice'
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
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
    const parsed = new URL(url)
    if (parsed.pathname !== '/dashboard/library') return undefined
    return url
  } catch {
    return undefined
  }
}

function thumbUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200_000) return undefined
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value)) return undefined
  return `data:image/webp;base64,${value.replace(/\s/g, '')}`
}

function parseItems(result: ToolResult): ViewItem[] {
  const structured = record(result.structuredContent)
  const rawItems = Array.isArray(structured?.items) ? structured.items : []
  const meta = record(result._meta?.['a47/media'])
  const mediaItems = Array.isArray(meta?.items) ? meta.items : []
  const mediaById = new Map<string, Record<string, unknown>>()
  for (const entry of mediaItems) {
    const row = record(entry)
    if (row && typeof row.id === 'string') mediaById.set(`${row.type}:${row.id}`, row)
  }
  const parsed: ViewItem[] = []
  for (const entry of rawItems) {
    const row = record(entry)
    if (!row || typeof row.id !== 'string' || !isType(row.type)) continue
    const media = mediaById.get(`${row.type}:${row.id}`)
    const thumb = record(media?.thumbnail)
    parsed.push({
      id: row.id,
      type: row.type,
      title: textOf(row.title) || 'Untitled',
      status: textOf(row.status),
      createdAt: textOf(row.createdAt),
      thumb: thumb?.mimeType === 'image/webp' ? thumbUrl(thumb.data) : undefined,
      src: httpUrl(media?.src),
      poster: httpUrl(media?.poster),
      expiresAt: textOf(media?.expiresAt) || undefined,
      openUrl: libraryUrl(media?.openUrl),
      refreshTried: false,
      broken: false,
    })
  }
  return parsed
}

function expired(item: ViewItem): boolean {
  if (!item.expiresAt) return false
  const time = Date.parse(item.expiresAt)
  return Number.isFinite(time) && time <= Date.now()
}

function applyContainer(ctx: McpUiHostContext | undefined) {
  const box = ctx?.containerDimensions
  const style = document.documentElement.style
  style.height = ''
  style.maxHeight = ''
  style.width = ''
  style.maxWidth = ''
  if (!box) return
  if ('height' in box && typeof box.height === 'number') {
    style.height = '100vh'
  } else if ('maxHeight' in box && typeof box.maxHeight === 'number') {
    style.maxHeight = `${box.maxHeight}px`
  }
  if ('width' in box && typeof box.width === 'number') {
    style.width = '100vw'
  } else if ('maxWidth' in box && typeof box.maxWidth === 'number') {
    style.maxWidth = `${box.maxWidth}px`
  }
}

function applyHost(ctx: McpUiHostContext | undefined) {
  if (!ctx) return
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
  applyContainer(ctx)
}

function applyPage(result: ToolResult, append: boolean) {
  if (result.isError) {
    note = result.content?.find((part) => part.type === 'text')?.text || 'Could not load the gallery.'
    if (!append) items = []
    return
  }
  note = ''
  const page = parseItems(result)
  const structured = record(result.structuredContent)
  nextCursor = typeof structured?.nextCursor === 'string' ? structured.nextCursor : null
  if (!append) {
    items = page
    return
  }
  const seen = new Set(items.map((item) => `${item.type}:${item.id}`))
  for (const item of page) {
    const key = `${item.type}:${item.id}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push(item)
  }
}

function selected(): ViewItem | undefined {
  return items.find((item) => item.id === selectedId)
}

function render() {
  if (!root) return
  root.replaceChildren()
  if (!sawResult && items.length === 0 && !note) {
    const loading = document.createElement('p')
    loading.className = 'empty'
    loading.textContent = 'Loading library…'
    root.append(loading)
    return
  }
  const current = selected()
  if (current) {
    root.append(detail(current))
    return
  }
  root.append(grid())
}

function grid(): HTMLElement {
  const wrap = document.createElement('div')
  const bar = document.createElement('div')
  bar.className = 'bar'
  const heading = document.createElement('strong')
  heading.textContent = 'Library'
  const count = document.createElement('span')
  count.className = 'muted'
  count.textContent = items.length === 1 ? '1 file' : `${items.length} files`
  bar.append(heading, count)
  wrap.append(bar)
  if (note) {
    const message = document.createElement('p')
    message.className = 'empty'
    message.textContent = note
    wrap.append(message)
  }
  if (items.length === 0 && !note) {
    const empty = document.createElement('p')
    empty.className = 'empty'
    empty.textContent = 'No ready files.'
    wrap.append(empty)
  }
  const list = document.createElement('div')
  list.className = 'grid'
  for (const item of items) list.append(card(item))
  wrap.append(list)
  if (nextCursor) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'text-button'
    more.textContent = busy ? 'Loading…' : 'Load more'
    more.disabled = busy
    more.addEventListener('click', () => { void loadMore() })
    const actions = document.createElement('div')
    actions.className = 'actions'
    actions.append(more)
    wrap.append(actions)
  }
  return wrap
}

function card(item: ViewItem): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'card'
  button.append(visual(item, true))
  const title = document.createElement('span')
  title.className = 'title'
  title.textContent = item.title
  const meta = document.createElement('span')
  meta.className = 'muted'
  const state = statusLine(item)
  meta.textContent = state
    ? `${state.replace(/\.$/, '')} · ${item.createdAt.slice(0, 10)}`
    : `${label(item.type)} · ${item.createdAt.slice(0, 10)}`
  button.append(title, meta)
  button.addEventListener('click', () => {
    selectedId = item.id
    render()
    void ensurePlayable(item)
  })
  return button
}

function statusLine(item: ViewItem): string | null {
  if (item.status === 'cancelled') return 'Cancelled'
  if (item.status === 'failed') return 'Failed'
  if (item.status !== 'completed') return 'Processing'
  if (item.broken || !item.src) {
    return item.type === 'video' ? 'File link expired' : 'Not ready.'
  }
  return null
}

function waveTile(): HTMLElement {
  const frame = document.createElement('div')
  frame.className = 'tile'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 64 64')
  svg.setAttribute('aria-hidden', 'true')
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
  frame.append(svg)
  return frame
}

function detail(item: ViewItem): HTMLElement {
  const wrap = document.createElement('div')
  const head = document.createElement('div')
  head.className = 'detail-head'
  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'back'
  back.textContent = 'Back'
  back.addEventListener('click', () => {
    selectedId = null
    render()
  })
  const title = document.createElement('strong')
  title.className = 'title'
  title.textContent = item.title
  head.append(back, title)
  wrap.append(head)
  const frame = document.createElement('div')
  frame.className = 'frame'
  frame.append(player(item))
  wrap.append(frame)
  if (item.broken) {
    const message = document.createElement('p')
    message.className = 'empty'
    message.textContent = 'This file could not be opened here.'
    wrap.append(message)
  }
  if (item.openUrl) wrap.append(openButton(item.openUrl))
  return wrap
}

function player(item: ViewItem): HTMLElement {
  const src = item.src
  if (statusLine(item) || !src) return visual(item, false)
  if (item.type === 'video') {
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    if (item.poster) video.poster = item.poster
    video.src = src
    video.addEventListener('error', () => { void refreshItem(item) })
    return video
  }
  if (item.type === 'voice') {
    const audio = document.createElement('audio')
    audio.controls = true
    audio.src = src
    audio.addEventListener('error', () => { void refreshItem(item) })
    return audio
  }
  const image = document.createElement('img')
  image.alt = item.title
  image.src = src
  image.addEventListener('error', () => { void refreshItem(item) })
  return image
}

function visual(item: ViewItem, compact: boolean): HTMLElement {
  const frame = item.type === 'voice' && !item.thumb ? waveTile() : document.createElement('div')
  if (!frame.classList.contains('tile')) frame.className = 'tile'
  if (item.thumb) {
    const image = document.createElement('img')
    image.alt = item.title
    image.src = item.thumb
    frame.append(image)
  } else if (item.type !== 'voice') {
    const fallback = document.createElement('div')
    fallback.className = 'thumb-fallback'
    const state = statusLine(item)
    fallback.textContent = state ?? (compact ? label(item.type) : item.title)
    frame.append(fallback)
  }
  const state = statusLine(item)
  if (state && item.thumb) {
    const badge = document.createElement('span')
    badge.className = 'badge'
    badge.textContent = state
    frame.append(badge)
  }
  return frame
}

function openButton(url: string): HTMLElement {
  const actions = document.createElement('div')
  actions.className = 'actions'
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'text-button'
  button.textContent = 'Open in app'
  button.addEventListener('click', () => { void app.openLink({ url }) })
  actions.append(button)
  return actions
}

function label(type: MediaType): string {
  switch (type) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'voice':
      return 'Voice'
    default: {
      const neverType: never = type
      return neverType
    }
  }
}

async function ensurePlayable(item: ViewItem) {
  if (item.src && expired(item)) await refreshItem(item)
}

async function refreshItem(item: ViewItem) {
  if (item.refreshTried) {
    item.broken = true
    render()
    return
  }
  item.refreshTried = true
  busy = true
  render()
  try {
    const result = await app.callServerTool({
      name: 'gallery_refresh_urls',
      arguments: { items: [{ id: item.id, type: item.type }] },
    })
    const match = parseItems(result).find((row) => row.id === item.id && row.type === item.type)
    if (result.isError || !match?.src) {
      item.broken = true
    } else {
      item.src = match.src
      item.poster = match.poster
      item.expiresAt = match.expiresAt
      if (match.openUrl) item.openUrl = match.openUrl
      item.broken = false
    }
  } catch {
    item.broken = true
  } finally {
    busy = false
    render()
  }
}

async function loadMore() {
  if (!nextCursor || busy) return
  busy = true
  render()
  const cursor = nextCursor
  try {
    const args: Record<string, unknown> = { cursor }
    if (filterType) args.type = filterType
    if (typeof filterLimit === 'number') args.limit = filterLimit
    const result = await app.callServerTool({ name: 'gallery_page', arguments: args })
    applyPage(result, true)
  } catch {
    note = 'Could not load more.'
  } finally {
    busy = false
    render()
  }
}

app.ontoolinput = (params) => {
  const args = params.arguments ?? {}
  if (typeof args.type === 'string') filterType = args.type
  if (typeof args.limit === 'number') filterLimit = args.limit
}

app.ontoolresult = (result) => {
  sawResult = true
  selectedId = null
  applyPage(result, false)
  render()
}

app.ontoolcancelled = () => {
  busy = false
  if (items.length === 0) note = 'Stopped.'
  render()
}

app.onhostcontextchanged = (ctx) => {
  applyHost(ctx)
}

app.onteardown = async () => ({})

void app.connect().then(() => {
  applyHost(app.getHostContext())
  render()
})
