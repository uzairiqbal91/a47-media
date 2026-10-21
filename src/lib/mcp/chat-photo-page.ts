import { PHOTO_EXPIRED_ERROR } from '@/lib/mcp/chat-photo'

const PAGE_STYLE = `
  :root { color-scheme: light dark; }
  body { margin: 0; font: 16px/1.4 system-ui, sans-serif; background: canvas; color: canvastext; }
  main { max-width: 420px; margin: 48px auto; padding: 0 20px; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { margin: 0 0 16px; }
  .drop { display: grid; gap: 12px; place-items: center; min-height: 180px; padding: 24px; border: 1.5px dashed color-mix(in srgb, canvastext 35%, transparent); border-radius: 16px; }
  button { appearance: none; border: 0; border-radius: 999px; padding: 10px 16px; background: canvastext; color: canvas; font: inherit; cursor: pointer; }
`

function page(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Add a photo</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>${body}</main>
</body>
</html>`
}

export function chatPhotoExpiredPage(): string {
  return page(`<h1>Link expired</h1><p>${PHOTO_EXPIRED_ERROR}</p>`)
}

export function chatPhotoUploadPage(token: string): string {
  const tokenJson = JSON.stringify(token)
  return page(`<h1>Add the photo</h1>
<p id="note">Drop it once. Then go back to the chat.</p>
<div class="drop" id="drop">
<label><input id="photo" type="file" accept="image/jpeg,image/png,image/webp" hidden><button type="button" id="choose">Choose a photo</button></label>
</div>
<script>
const token = ${tokenJson}
const note = document.getElementById('note')
const input = document.getElementById('photo')
const choose = document.getElementById('choose')
choose.addEventListener('click', () => input.click())
input.addEventListener('change', () => { const file = input.files && input.files[0]; if (file) upload(file) })
const drop = document.getElementById('drop')
drop.addEventListener('dragover', (event) => event.preventDefault())
drop.addEventListener('drop', (event) => {
  event.preventDefault()
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]
  if (file) upload(file)
})
async function upload(file) {
  choose.disabled = true
  note.textContent = 'Saving the photo.'
  try {
    const prepared = await fetch(location.pathname + location.search, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'prepare', token, contentType: file.type, fileSize: file.size }),
    })
    const prep = await prepared.json()
    if (!prepared.ok || !prep.signedUrl || !prep.token) {
      note.textContent = prep.message || 'That photo could not be saved. Try again.'
      choose.disabled = false
      return
    }
    const put = await fetch(prep.signedUrl, {
      method: 'PUT',
      headers: { 'content-type': prep.contentType || file.type, 'x-upsert': 'false' },
      body: file,
    })
    if (!put.ok) {
      note.textContent = 'That photo could not be saved. Try again.'
      choose.disabled = false
      return
    }
    const finished = await fetch(location.pathname + location.search, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'finish', token: prep.token }),
    })
    const done = await finished.json()
    if (!finished.ok) {
      note.textContent = done.message || 'That photo could not be saved. Try again.'
      choose.disabled = false
      return
    }
    note.textContent = 'Saved. Go back to the chat and continue.'
    drop.hidden = true
  } catch {
    note.textContent = 'That photo could not be saved. Try again.'
    choose.disabled = false
  }
}
</script>`)
}
