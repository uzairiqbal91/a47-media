import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps'

type Card = {
  mode: 'preview' | 'result'
  brandName: string
  handle: string
  caption: string
  mediaUrls: string[]
  mediaKind: 'image' | 'video'
  aiScore: number | null
  scoreNote: string | null
  postedToday: number
  dailyCap: number
  approvalId: string | null
  postId: string
  workspaceId: string
  resultText: string | null
}

type ToolResult = {
  content?: { type?: string; text?: string }[]
  structuredContent?: unknown
  isError?: boolean
}

const root = document.getElementById('root')
const app = new App(
  { name: 'A47 post it', version: '1' },
  { availableDisplayModes: ['inline'], tools: { listChanged: false } },
  { autoResize: true },
)

let card: Card | null = null
let busy = false
let note = ''

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function mediaUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4000) return null
  if (value.startsWith('data:image/') && value.length < 200_000) return value
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
      return url.toString()
    }
  } catch {
    return null
  }
  return null
}

function parseCard(result: ToolResult): Card | null {
  const row = record(result.structuredContent)
  if (!row || (row.mode !== 'preview' && row.mode !== 'result')) return null
  if (typeof row.postId !== 'string' || typeof row.workspaceId !== 'string') return null
  const media = Array.isArray(row.mediaUrls) ? row.mediaUrls.map(mediaUrl).filter((url): url is string => Boolean(url)) : []
  return {
    mode: row.mode,
    brandName: textOf(row.brandName) || 'Brand',
    handle: textOf(row.handle) || '@instagram',
    caption: textOf(row.caption),
    mediaUrls: media,
    mediaKind: row.mediaKind === 'video' ? 'video' : 'image',
    aiScore: typeof row.aiScore === 'number' ? row.aiScore : null,
    scoreNote: textOf(row.scoreNote) || null,
    postedToday: typeof row.postedToday === 'number' ? row.postedToday : 0,
    dailyCap: typeof row.dailyCap === 'number' ? row.dailyCap : 0,
    approvalId: typeof row.approvalId === 'string' ? row.approvalId : null,
    postId: row.postId,
    workspaceId: row.workspaceId,
    resultText: textOf(row.resultText) || null,
  }
}

function resultText(result: ToolResult): string {
  return result.content?.find((part) => part.type === 'text')?.text ?? ''
}

function applyHost(ctx: McpUiHostContext | undefined) {
  if (!ctx) return
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
}

function line(className: string, text: string): HTMLParagraphElement {
  const node = document.createElement('p')
  node.className = className
  node.textContent = text
  return node
}

function render() {
  if (!root) return
  root.replaceChildren()
  if (!card) {
    root.append(line('meta', note || 'Loading the post…'))
    return
  }
  root.append(line('brand', card.brandName), line('handle', card.handle))
  const stage = document.createElement('div')
  stage.className = 'stage'
  const url = card.mediaUrls[0]
  if (url && card.mediaKind === 'video') {
    const video = document.createElement('video')
    video.controls = true
    video.src = url
    stage.append(video)
  } else if (url) {
    const image = document.createElement('img')
    image.alt = ''
    image.src = url
    stage.append(image)
  } else {
    stage.append(line('meta', 'No media yet'))
  }
  root.append(stage)
  if (card.caption) root.append(line('caption', card.caption))
  const score = card.aiScore == null ? 'AI score: not checked yet' : `AI score: ${Math.round(card.aiScore)}`
  root.append(line('meta', score))
  if (card.scoreNote) root.append(line('warn', card.scoreNote))
  if (card.dailyCap > 0) root.append(line('meta', `Today: ${card.postedToday} of ${card.dailyCap}`))
  if (card.mode === 'result' || card.resultText) {
    const outcome = document.createElement('p')
    outcome.className = 'result'
    const text = card.resultText || note
    if (text.startsWith('https://')) {
      const link = document.createElement('a')
      link.href = text
      link.textContent = text
      link.target = '_blank'
      link.rel = 'noreferrer'
      outcome.append(link)
    } else {
      outcome.textContent = text
    }
    root.append(outcome)
    return
  }
  const actions = document.createElement('div')
  actions.className = 'actions'
  const postNow = document.createElement('button')
  postNow.type = 'button'
  postNow.className = 'primary'
  postNow.textContent = 'Post now'
  postNow.disabled = busy || !card.approvalId
  postNow.addEventListener('click', () => { void confirm() })
  const reason = document.createElement('input')
  reason.type = 'text'
  reason.placeholder = 'Why skip this?'
  reason.maxLength = 500
  const skip = document.createElement('button')
  skip.type = 'button'
  skip.textContent = 'Skip'
  skip.disabled = busy
  skip.addEventListener('click', () => { void skipThis(reason.value) })
  actions.append(postNow, reason, skip)
  root.append(actions)
  if (note) root.append(line('meta', note))
}

async function confirm() {
  if (!card?.approvalId || busy) return
  busy = true
  note = ''
  render()
  try {
    const result = await app.callServerTool({
      name: 'post_it',
      arguments: {
        post_id: card.postId,
        workspace_id: card.workspaceId,
        confirm: true,
        approval_id: card.approvalId,
      },
    })
    applyResult(result)
  } catch {
    note = 'That did not go through. Check the post status before trying again.'
  }
  busy = false
  render()
}

async function skipThis(reason: string) {
  if (!card || busy) return
  const trimmed = reason.trim()
  if (!trimmed) {
    note = 'Add a reason, then skip.'
    render()
    return
  }
  busy = true
  note = ''
  render()
  try {
    const result = await app.callServerTool({
      name: 'skip_post',
      arguments: {
        post_id: card.postId,
        workspace_id: card.workspaceId,
        reason: trimmed,
      },
    })
    note = resultText(result) || 'Skipped.'
    card = { ...card, mode: 'result', resultText: note }
  } catch {
    note = 'Could not skip that post.'
  }
  busy = false
  render()
}

function applyResult(result: ToolResult) {
  const text = resultText(result)
  const next = parseCard(result)
  if (next) {
    card = { ...next, resultText: next.resultText || text || null, mode: 'result' }
    note = ''
    return
  }
  note = text || 'No result.'
  if (card) card = { ...card, mode: 'result', resultText: note }
}

app.ontoolresult = (result) => {
  if (result.isError && !result.structuredContent) {
    note = resultText(result) || 'Could not load this post.'
    render()
    return
  }
  const next = parseCard(result)
  if (next) {
    card = next
    note = ''
  } else {
    note = resultText(result)
  }
  render()
}

app.onhostcontextchanged = (ctx) => { applyHost(ctx) }

void app.connect().then(() => {
  applyHost(app.getHostContext())
  render()
})
