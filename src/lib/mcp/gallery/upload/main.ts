import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps'

const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp'])

type ToolResult = {
  content?: { type?: string; text?: string }[]
  structuredContent?: unknown
  isError?: boolean
}

const root = document.getElementById('root')
const app = new App(
  { name: 'A47 chat photo', version: '1' },
  { availableDisplayModes: ['inline'] },
  { autoResize: true },
)

let note = 'Drop the photo once.'
let busy = false
let saved = false

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function textOf(result: ToolResult, fallback: string): string {
  return result.content?.find((part) => part.type === 'text')?.text || fallback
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
  title.textContent = saved ? 'Saved. Continuing.' : 'Add the photo'
  const line = document.createElement('p')
  line.className = saved ? 'saved' : 'muted'
  line.id = 'note'
  line.textContent = note
  drop.append(title, line)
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

async function upload(file: File) {
  if (busy || saved) return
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
      arguments: { contentType: file.type, fileSize: file.size },
    })
    const prep = record(prepared.structuredContent)
    const signedUrl = typeof prep?.signedUrl === 'string' ? prep.signedUrl : ''
    const token = typeof prep?.token === 'string' ? prep.token : ''
    const contentType = typeof prep?.contentType === 'string' ? prep.contentType : file.type
    if (prepared.isError || !signedUrl || !token) {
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
      arguments: { token },
    })
    const done = record(finished.structuredContent)
    const id = typeof done?.id === 'string' ? done.id : ''
    if (finished.isError || !id) {
      note = textOf(finished, 'That photo could not be saved. Try again.')
      return
    }
    saved = true
    note = 'Saved. Continuing.'
    await app.updateModelContext({
      content: [{
        type: 'text',
        text: [
          'A chat photo was saved.',
          `id: ${id}`,
          'Use it as start_video references [{ id, role: "first_frame" }] or start_image references [{ id }].',
          'Do not show this id. Do not ask the person to paste it.',
        ].join(' '),
      }],
    })
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'The photo is saved. Continue what I asked. Do not show its id.' }],
    })
  } catch {
    note = 'That photo could not be saved. Try again.'
  } finally {
    busy = false
    render()
  }
}

app.onhostcontextchanged = (ctx) => applyHost(ctx)
app.onteardown = async () => ({})

render()
void app.connect().then(() => applyHost(app.getHostContext())).catch(() => {
  // The form is already on screen. A missing host bridge still leaves the drop zone.
})
