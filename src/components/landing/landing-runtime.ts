// Behaviour for the signed-out homepage, ported from Fish's landing redesign R5 (final R5 of 2 Oct, with its fix round).
// The markup is rendered by <Landing />; this wires the interactive parts inside that root:
// the curved 3D wall, the typed headline word, recipes filling the prompt box, the three studio
// sections and their sounds, the use-case showcase, the gap-free gallery, the recipe dialog,
// the FAQ and the footer clip. Everything it attaches is removed by the returned cleanup.

import {
  EXAMPLES,
  EXAMPLE_MEDIA,
  FAQS,
  STUDIO,
  IMAGE_CARDS,
  USE_CASES,
  type Example,
  type StudioItem,
  type StudioSlot,
  type StudioSlotId,
  type UseCase,
} from './landing-data'

export const LANDING_DRAFT_KEY = 'a47.landing.draft'

interface LandingOptions {
  /** Client-side navigation (the app router). */
  navigate: (href: string) => void
}

type WallGeometry = { R: number; P: number; step: number; max: number; px: number }
type SoundOwner = 'sound' | 'showcase' | 'dialog'

const BY_ID: Record<string, Example> = Object.fromEntries(EXAMPLES.map((e) => [e.id, e]))
// The page says "Audio", as the app's tab does. `Voice` stays the internal type (data-type, the draft).
const typeLabel = (t: string) => (t === 'Voice' ? 'Audio' : t)
// The credit under an example: the model production lists, or the example's own line. None without a model.
const credit = (ex: Example) => ex.credit ?? (ex.model ? `Made on ${ex.model}` : '')
const hasMedia = (ex: Example) => ex.type === 'Voice' || !!EXAMPLE_MEDIA[ex.id]
// A clip is a video. A voice's .mp3 plays only from a Listen button, never on hover or pick.
const hasClip = (ex: Example) => ex.type !== 'Voice' && !!EXAMPLE_MEDIA[ex.id]?.clip
const voiceSrc = (ex: Example | null) => (ex?.type === 'Voice' ? EXAMPLE_MEDIA[ex.id]?.clip ?? '' : '')
// The prompt box's cap: four lines (the CSS max-height says the same). scrollHeight counts the 8px top padding,
// so 96 = four 24px lines exactly. It was 180: seven lines pushed the type pills off a laptop screen after a pick.
const BOX_LINES = 96
// A prompt written for a start picture can't remake its clip on its own, so it gets no one-click recipe:
// the prompt still shows, and this line stands where the button was (popup, showcase, prompt chip).
const NEEDS_PICTURE = 'Needs a start picture'
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, (c) => ESC[c])
// A click the browser should handle itself: Cmd/Ctrl/Shift/Alt (a new tab or window) or not the main button.
const newTab = (e: Event) => { const m = e as MouseEvent; return m.metaKey || m.ctrlKey || m.shiftKey || m.altKey || m.button !== 0 }
export const clock = (sec?: number) => {
  const t = Math.round(sec || 0)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}
// `more`: the text is the opening of a longer prompt, so it ends in an ellipsis.
const opening = (it: StudioItem) => {
  const t = (it.text ?? '').trim()
  return it.more ? `${t}${/[.!?]$/.test(t) ? ' ' : ''}…` : it.text ?? ''
}

// The wall, calm-first (R5). At rest: Gallery walk, Podcast intro and Lemon and salt left of centre, Sneaker
// pivot in the middle, then Palm ride, Terrace door and Sneaker reveal; the louder clips wait round the back.
const WALL = ['sneakerpivot', 'palmride', 'terracedoor', 'sneakerreveal', 'launch', 'camptea', 'tealeaves', 'polostrike', 'goldgown', 'gallerywalk', 'podcast', 'lemonsalt']
  .map((id) => BY_ID[id])
  .filter((ex): ex is Example => !!ex && hasMedia(ex))

// Headline words, and the wall examples each one points at (it shows their tag; it doesn't move the wall).
// Each word has two cards six places apart on the 12-card ring, so on a laptop one of them is always in view
// as the wall drifts (a phone's arc shows a little under ±3 cards, so it can miss for a moment).
const WORDS = ['reel', 'ad', 'product shot', 'voiceover', 'post', 'story']
const CUE: Record<string, string[]> = {
  'product shot': ['sneakerpivot', 'tealeaves'],
  reel: ['palmride', 'polostrike'],
  story: ['terracedoor', 'goldgown'],
  ad: ['sneakerreveal', 'gallerywalk'],
  post: ['lemonsalt', 'camptea'],
  voiceover: ['launch', 'podcast'],
}

// Gallery (R5): 17 tiles, calm first, the louder and cooler ones in the second batch. Both batches end
// straight at 5, 4, 3 and 2 columns. Height as a share of the column width: [natural, least, most].
const GALLERY_ORDER = ['sneakerpivot', 'launch', 'palmride', 'caferush', 'marinadusk', 'lemonsalt', 'podcast', 'gallerywalk', 'plateddish', 'terracedoor',
  'desertresort', 'goldgown', 'liquidmetal', 'camptea', 'markhor', 'polostrike', 'tealeaves']
const G_H: Record<Example['ratio'], [number, number, number]> = {
  '9:16': [16 / 9, 1.1, 16 / 9],
  '16:9': [9 / 16, 9 / 16, 0.8],
  '1:1': [1, 0.85, 1.25],
  Audio: [1, 0.8, 1.6],
}

const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2h3.2v12H3.5zM9.3 2h3.2v12H9.3z" fill="currentColor"/></svg>'
const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.2 14 8 4 13.8z" fill="currentColor"/></svg>'
const ICON_MUTED = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.4 6.2h2.3L7.8 3.4v9.2L4.7 9.8H2.4z" fill="currentColor" stroke-linejoin="round"/><path d="M10.6 6.2l3.2 3.6M13.8 6.2l-3.2 3.6"/></svg>'
const ICON_SOUND = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.4 6.2h2.3L7.8 3.4v9.2L4.7 9.8H2.4z" fill="currentColor" stroke-linejoin="round"/><path d="M10.4 6c.8.8.8 3.2 0 4M12.6 4.2c1.6 1.7 1.6 5.9 0 7.6"/></svg>'

// Still + (optional) clip. Clips never autoplay: they play on hover (mouse only) or when picked.
// A voice shows its cover (what it's about: the mic for Podcast intro, the bottle for Drop-day voiceover;
// Fish, 12 Oct, ENG-1244) under a dark wash, with still strokes drawn from the file's 16 peaks on top.
// No cover: a charcoal card with the strokes.
function posterLayers(ex: Example, { clip = true } = {}): string {
  if (ex.type === 'Voice') {
    const i = EXAMPLES.indexOf(ex)
    const m = EXAMPLE_MEDIA[ex.id]
    const pk = m?.peaks
    const h = (k: number) => 18 + Math.round((pk && pk.length === 16 ? pk[k] : Math.abs(Math.sin(k * 1.7 + i))) * 70)
    const cover = m?.poster ? `<img class="photo" src="${m.poster}" alt="" decoding="async" draggable="false">` : ''
    return `${cover}<span class="poster voice${cover ? ' on-photo' : ''}" aria-hidden="true"></span><span class="wave" aria-hidden="true">${Array.from({ length: 16 }, (_, k) => `<b style="height:${h(k)}%"></b>`).join('')}</span>`
  }
  const m = EXAMPLE_MEDIA[ex.id]
  if (!m?.poster) return '<span class="poster" aria-hidden="true"></span>'
  return `<img class="photo" src="${m.poster}" alt="" decoding="async" draggable="false">`
    + (clip && m.clip ? `<video class="clip" src="${m.clip}" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>` : '')
}

function cardInner(ex: Example): string {
  const icon = ex.type === 'Voice' ? '♪' : ex.type === 'Image' ? '◻' : '▶'
  return `
    ${posterLayers(ex)}
    <span class="shade" aria-hidden="true"></span>
    <span class="top"><span class="tag">${esc(typeLabel(ex.tag))}</span><span class="len">${icon} ${esc(ex.len)}</span></span>
    <span class="cap"><span class="cap-title">${esc(ex.title)}</span><span class="cap-use">Use this prompt ↓</span></span>
    ${hasClip(ex) ? '<span class="progress" aria-hidden="true"><i></i></span>' : ''}`
}

// ── Studios (R4): each point's real example ─────────────────────────
// The Video and Image cards show 1–3 panes, a labelled pair or a 2×2 grid, each pane at its output's own
// shape; their clips play in view, muted, with one pause button. The Audio cards hold the real voices and scenes.
const STUDIO_TYPE = { video: 'Video', image: 'Image', audio: 'Voice' } as const // internal type; it reads "Audio"
type StudioName = keyof typeof STUDIO_TYPE
const POINT_MODEL: Partial<Record<StudioSlotId, string>> = { a1: 'Qwen voices (DashScope)', a2: 'Seed Audio 1.0' }

function framePanel(slot: StudioSlot): string {
  const items = slot.items
  const n = slot.kind === 'pair' ? 2 : slot.kind === 'grid' ? 4 : Math.max(1, Math.min(3, items.length))
  const rows = slot.kind === 'grid' ? 2 : 1
  const perRow = n / rows
  const fit = items.length > 0
  const ratio = (it?: StudioItem) => (it?.w && it.h ? it.w / it.h : 0)
  const rs = Array.from({ length: n }, (_, k) => ratio(items[k]) || ratio(items[0]) || 1)
  const rsum = Math.max(...Array.from({ length: rows }, (_, r) => rs.slice(r * perRow, (r + 1) * perRow).reduce((a, b) => a + b, 0)))
  // Pairs carry their two labels; single panes (the camera moves) carry their own names. A grid of
  // four from one prompt needs no labels.
  const label = (k: number) => slot.labels?.[k] || (slot.kind === 'single' && items[k] ? items[k].role || items[k].title : '') || ''
  const panes = Array.from({ length: n }, (_, k) => {
    const it = items[k]
    const tag = label(k) ? `<span class="tag">${esc(label(k))}</span>` : ''
    // --focus: where a pane crops around when it fills the frame (studio-media.json "focus", an object-position).
    const focus = it?.focus ? `;--focus:${esc(it.focus)}` : ''
    const style = fit ? ` style="--r:${rs[k].toFixed(4)}${focus}"` : ''
    if (!it) return `<div class="st-pane"${style}>${tag}</div>`
    const alt = [label(k), it.title].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(': ')
    const clip = it.clip ? `<video class="clip" src="${esc(it.clip)}" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>` : ''
    return `<div class="st-pane${it.clip ? ' has-clip' : ''}"${style}><img src="${esc(it.poster)}" alt="${esc(alt)}" loading="lazy" decoding="async" draggable="false">${clip}${tag}</div>`
  }).join('')
  // V1 (R5): one tall clip and two wide ones stack as tall | wide-over-wide. In one row they'd shrink to a
  // 70px strip in a 304px card; stacked, the tall one takes the frame's full height (Fill the frame, 2 Oct).
  const stack = slot.kind === 'single' && n === 3 && rs[0] < 1 && rs[1] > 1 && rs[2] > 1
  const pair = fit && slot.kind === 'pair' // the two panes split the width at full height (Fill the frame)
  const vars = !fit ? '' : stack
    ? ` style="--r1:${rs[0].toFixed(4)}"`
    : ` style="--rows:${rows};--rsum:${rsum.toFixed(4)};--gh:${(perRow - 1) * 8}px;--gv:${(rows - 1) * 8}px"`
  const src = items.find((it) => it.text)
  const made = items.find((it) => it.model)
  // A slot's own caption replaces the plain credit when the panes weren't all made the same way (V1).
  const creditLine = slot.caption ? esc(slot.caption) : made ? `Made on ${esc(made.model)}` : ''
  return `<div class="st-frame${slot.kind === 'grid' ? ' is-grid' : ''}${fit ? ' is-fit' : ''}${stack ? ' is-stack' : ''}${pair ? ' is-pair' : ''}"${vars}>${panes}</div>
    <div class="st-cap">${src ? `<p class="st-prompt">${esc(opening(src))}</p>` : ''}${creditLine ? `<p class="st-credit">${creditLine}</p>` : ''}</div>`
}
// A Video or Image demo. <Landing /> renders these on the server: filled in after hydration, they grew the
// studios from 260px to their full height while in view on a tall screen.
export const studioPanel = (id: StudioSlotId) => `<div class="st-panel">${framePanel(STUDIO[id])}</div>`

// ── Image studio hover cards (ENG-1408, Fish signed prototype v6, 27 Nov) ──
// Three stills, no clips. At rest each card shows its input; active, it acts out its verb inside the same frame:
// Make rings the picture you keep, Place drops the new scene over the product (which settles in the corner as the
// reference), Retouch wipes the changed picture in up to a line you can move. initLanding wires them up.
const ihImg = (it: StudioItem | undefined, alt: string, focus?: string) => it?.poster
  ? `<img src="${esc(it.poster)}" alt="${esc(alt)}" loading="lazy" decoding="async" draggable="false"${focus ? ` style="object-position:${esc(focus)}"` : ''}>`
  : ''
const ihCap = (line: string, credit: string) =>
  `<div class="st-cap ih-cap"><p class="ih-line">${esc(line)}</p><p class="st-credit">${esc(credit)}</p></div>`
function placePanel(): string {
  const [prod, scene] = STUDIO.i2.items
  const [prodLabel, sceneLabel] = STUDIO.i2.labels ?? ['Your product', 'The new scene']
  return `<div class="st-panel ih" data-ih="place"><div class="st-frame ih-frame"><div class="st-pane ih-place" tabindex="0" role="group" aria-label="${esc(prodLabel)} and ${esc(sceneLabel.toLowerCase())}">
    <div class="ih-scene">${ihImg(scene, `${sceneLabel}: ${scene?.title ?? ''}`, IMAGE_CARDS.i2.sceneFocus)}<span class="tag ih-scene-tag">${esc(sceneLabel)} <b>· ${esc(scene?.model ?? '')}</b></span></div>
    <div class="ih-prod">${ihImg(prod, `${prodLabel}: ${prod?.title ?? ''}`, prod?.focus)}<span class="tag">${esc(prodLabel)}</span></div>
    <span class="tag ih-ref-tag" aria-hidden="true">${esc(prodLabel)}</span>
  </div></div>${ihCap(IMAGE_CARDS.i2.quote, `Made on ${scene?.model ?? ''}`)}</div>`
}
function retouchPanel(): string {
  const [before, after] = STUDIO.i3.items
  const [beforeLabel, afterLabel] = STUDIO.i3.labels ?? ['Before', 'One area changed']
  const f = IMAGE_CARDS.i3.focus
  return `<div class="st-panel ih" data-ih="retouch"><div class="st-frame ih-frame"><div class="st-pane ih-wipe" role="slider" tabindex="0" aria-label="Before and after: how much of the changed picture shows" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="Before only">
    ${ihImg(before, `${beforeLabel}: ${before?.title ?? ''}`, f)}<span class="tag ih-before-tag">${esc(beforeLabel)}</span>
    <div class="ih-after">${ihImg(after, `${afterLabel}: ${after?.title ?? ''}`, f)}<span class="tag">${esc(afterLabel)}</span></div>
    <span class="ih-bar" aria-hidden="true"></span>
  </div></div>${ihCap(IMAGE_CARDS.i3.quote, `Made on ${after?.model ?? ''}`)}</div>`
}
// Make (i1) is React's: its four pictures are buttons (ui/plain-button), see ImageMakePanel in Landing.tsx.
export const imagePanel = (id: 'i2' | 'i3') => (id === 'i2' ? placePanel() : retouchPanel())

// A still waveform from the file's real peaks (64 bars). Drawn twice: the second copy is the
// played part, uncovered with clip-path while the sound plays.
function waveSVG(peaks: number[], cls: string): string {
  const H = 28
  const n = peaks.length || 1
  const bars = peaks.map((p, i) => {
    const h = Math.max(1.5, Math.min(1, p) * H)
    return `<rect x="${i + 0.25}" y="${((H - h) / 2).toFixed(2)}" width="0.5" height="${h.toFixed(2)}"/>`
  }).join('')
  return `<svg class="${cls}" viewBox="0 0 ${n} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${bars}</svg>`
}

// Voiceover (Fish's Figma frame 64:673): a portrait per voice, its name, one line on the voice and a play button.
function voiceCards(items: StudioItem[]): string {
  return `<ol class="vo-list">${items.map((it) => `<li class="vo" data-src="${esc(it.audio)}" data-dur="${it.dur ?? ''}" data-title="${esc(it.title)}">
      <img class="vo-face" src="${esc(it.image)}" alt="" loading="lazy" decoding="async" draggable="false">
      <p class="vo-name"><b>${esc(it.title)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</p>
      <button class="au-play" type="button" aria-label="Play ${esc(it.title)}">${ICON_PLAY}</button>
    </li>`).join('')}</ol>`
}

function audioPanel(id: StudioSlotId, slot: StudioSlot): string {
  const items = slot.items
  if (id === 'a1' && items.length && items.every((it) => it.image)) return voiceCards(items)
  // The app's voice previews all read the same line, so it's shown once under the list, not three times.
  const shared = items.length > 1 && items.every((it) => it.text === items[0].text) ? items[0] : null
  const rows = items.map((it) => `<li class="au-row" data-src="${esc(it.audio)}" data-dur="${it.dur ?? ''}" data-title="${esc(it.title)}">
      <button class="au-play" type="button" aria-label="Play ${esc(it.title)}">${ICON_PLAY}</button>
      <p class="au-name"><b>${esc(it.title)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</p>
      <span class="au-dur">${clock(it.dur)}</span>
      <span class="au-wave" aria-hidden="true">${waveSVG(it.peaks ?? [], 'au-base')}${waveSVG(it.peaks ?? [], 'au-done')}</span>
      ${!shared && it.text ? `<p class="au-text">${esc(opening(it))}</p>` : ''}
    </li>`).join('')
  const model = POINT_MODEL[id] || items[0]?.model
  return `${items.length ? `<ol class="au-list">${rows}</ol>` : ''}
    <div class="st-cap">${shared ? `<p class="st-prompt">“${esc(opening(shared))}”</p>` : ''}${model && items.length ? `<p class="st-credit">Made on ${esc(model)}</p>` : ''}</div>`
}

// ── Use cases: the scroll-driven showcase (Fish, v24; four use cases from R3, 30 Sep) ──
// Product launch · Cinematic vlogs · UGC videos · Commentaries. Wide outputs fill the card; the rest play
// uncropped in a frame. A use case that speaks gets the speaker button (muted until pressed). Every use case
// offers "Use this recipe" (Fish, 12 Oct, ENG-1244); for a start-picture recipe the prompt chip then says
// "needs a start picture", so the box still tells the truth.
interface Feature extends UseCase {
  ex: Example
  cta: boolean
  clip: string | null
  still: string | null
  fit: 'cover' | 'frame'
  ratio: string
}
const FEATURES: Feature[] = USE_CASES.flatMap((u) => {
  const ex = BY_ID[u.recipe]
  const m = EXAMPLE_MEDIA[u.recipe]
  if (!ex) return []
  return [{
    ...u,
    ex,
    cta: true,
    clip: m?.clip ?? null,
    still: m?.poster ?? null,
    fit: m && m.w / m.h > 1.2 ? 'cover' : 'frame',
    ratio: m ? `${m.w} / ${m.h}` : '9 / 16',
  }]
})

function featureLayer(f: Feature): string {
  const c = credit(f.ex)
  const cap = `<span class="fs-cap">${esc(f.ex.title)}${c ? ` · ${esc(c)}` : ''}</span>`
  const img = f.still ? `<img src="${f.still}" alt="" decoding="async" draggable="false">` : ''
  const vid = f.clip ? `<video class="fs-vid" data-src="${f.clip}" poster="${f.still ?? ''}" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>` : ''
  if (f.fit === 'cover') return `<div class="fs-layer" aria-hidden="true">${img}${vid}${cap}</div>`
  // The frame takes the output's own shape from --ar, so the phone rule can still fill the 4:5 card with it.
  const amb = f.still ? `<img class="fs-amb" src="${f.still}" alt="" decoding="async" draggable="false">` : ''
  return `<div class="fs-layer is-frame" aria-hidden="true">${amb}<div class="fs-frame" style="--ar:${f.ratio}">${img}${vid}${cap}</div></div>`
}

// Gallery bands: tiles go tallest-first into the lightest column, keep the curated order inside
// each column, then every column is cropped to one shared height so the wall ends on a straight line.
function galleryHTML(batch: Example[], cols: number): string {
  const items = batch.map((ex, i) => { const [h, lo, hi] = G_H[ex.ratio]; return { ex, i, h, lo, hi } })
  const col = Array.from({ length: Math.min(cols, items.length) }, () => ({ list: [] as typeof items, h: 0 }))
  ;[...items].sort((a, b) => b.h - a.h || a.i - b.i).forEach((t) => {
    const c = col.reduce((m, x) => (x.h < m.h ? x : m))
    c.list.push(t)
    c.h += t.h
  })
  const sum = (c: (typeof col)[number], k: 'lo' | 'hi') => c.list.reduce((n, t) => n + t[k], 0)
  const lo = Math.max(...col.map((c) => sum(c, 'lo')))
  const hi = Math.min(...col.map((c) => sum(c, 'hi')))
  const avg = col.reduce((n, c) => n + c.h, 0) / col.length
  const H = lo <= hi ? Math.min(hi, Math.max(lo, avg)) : (lo + hi) / 2
  col.forEach((c) => {
    c.list.sort((a, b) => a.i - b.i)
    const d = H - c.h
    const room = c.list.map((t) => (d > 0 ? t.hi - t.h : t.h - t.lo))
    const R = room.reduce((n, r) => n + r, 0)
    c.list.forEach((t, k) => { t.h += R >= Math.abs(d) ? (d * room[k]) / R : (d * t.h) / c.h })
  })
  return col.map((c) => `<div class="g-col">${c.list.map(({ ex, h }) => {
    const line = [credit(ex), ex.len].filter(Boolean).join(' · ')
    return `<button type="button" class="g-tile${hasClip(ex) ? ' has-clip' : ''}" data-id="${ex.id}" style="aspect-ratio:1 / ${h.toFixed(4)}" aria-label="Open the recipe: ${esc(ex.title)}">${posterLayers(ex)}<span class="g-shade" aria-hidden="true"></span><span class="g-cap"><b>${esc(ex.title)}</b><span>${esc(line)}</span></span></button>`
  }).join('')}</div>`).join('')
}

export function initLanding(host: HTMLElement, { navigate }: LandingOptions): () => void {
  const $ = <T extends Element = HTMLElement>(s: string) => host.querySelector<T>(s)
  const $$ = <T extends Element = HTMLElement>(s: string) => [...host.querySelectorAll<T>(s)]
  const need = <T extends Element = HTMLElement>(s: string) => {
    const el = $<T>(s)
    if (!el) throw new Error(`Landing: missing ${s}`)
    return el
  }

  const ctrl = new AbortController()
  const { signal } = ctrl
  const on = (el: EventTarget, type: string, fn: (e: Event) => void, opts: AddEventListenerOptions = {}) =>
    el.addEventListener(type, fn, { ...opts, signal })
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn() }, ms); timers.add(t); return t }
  const cancel = (t: ReturnType<typeof setTimeout> | undefined) => { if (t) { clearTimeout(t); timers.delete(t) } }
  const observers: IntersectionObserver[] = []
  const watch = (cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) => {
    const io = new IntersectionObserver(cb, opts)
    observers.push(io)
    return io
  }
  let disposed = false
  let frame = 0

  // ── Toast ───────────────────────────────────────────────────────
  const toastEl = need('#toast')
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  function toast(msg: string) {
    toastEl.textContent = msg
    toastEl.classList.add('show')
    cancel(toastTimer)
    toastTimer = later(() => toastEl.classList.remove('show'), 2600)
  }

  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)')
  const smallMQ = matchMedia('(max-width: 760px)')
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)')
  let reduce = reduceMQ.matches

  // ── Never on load (Fish's rule): nothing loads or plays on its own until the visitor does something ──
  // On a tall screen (a portrait iPad, a 1440px-tall monitor) the Video studio is in view at load. In-view
  // playback, the showcase and the footer clip wait for a first gesture (armed): a wheel, a touch, a press or a
  // key counts at once. A scroll (a scrollbar drag, a scripted scroll) counts only after the scroll position has
  // been still for 600ms since load, and every scroll inside that wait starts it again. So the browser's own
  // scrolls at load never count: a /#link's smooth jump (the app's html scrolls smoothly) and a reload's restored
  // position with the small nudge after it. Once still, a scroll of more than 2px counts. Hover and picks were
  // always gestures, so they're unchanged.
  let armed = false
  const armers: (() => void)[] = []
  const onArm = (fn: () => void) => { if (armed) fn(); else armers.push(fn) }
  const armCtrl = new AbortController() // the gesture listeners go as soon as one of them fires
  const STILL_MS = 600
  let stillTimer: ReturnType<typeof setTimeout> | undefined
  let stillFrame = 0
  let stillY: number | null = null // where the page came to rest; null while it's still moving
  function arm() {
    if (armed || disposed) return
    armed = true
    armCtrl.abort()
    clearTimeout(stillTimer)
    cancelAnimationFrame(stillFrame)
    armers.splice(0).forEach((fn) => fn())
  }
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, arm, { capture: true, passive: true, signal: armCtrl.signal })
  }
  // Stillness is confirmed in an animation frame, after that frame's scroll events: if a jump is still running
  // behind a busy main thread, its next scroll event lands first, cancels the frame and starts the wait again.
  function waitStill() {
    clearTimeout(stillTimer)
    cancelAnimationFrame(stillFrame)
    stillTimer = setTimeout(() => { stillFrame = requestAnimationFrame(() => { stillY = window.scrollY }) }, STILL_MS)
  }
  function scrollArms() {
    if (stillY === null) waitStill()
    else if (Math.abs(window.scrollY - stillY) > 2) arm()
  }
  const settle = () => {
    if (armed || disposed) return
    window.addEventListener('scroll', scrollArms, { passive: true, signal: armCtrl.signal })
    waitStill()
  }
  if (document.readyState === 'complete') settle()
  else on(window, 'load', settle, { once: true })

  // ── Sound: one at a time, only when someone presses play ────────
  // A "row" is anything with data-src and data-title that owns a play button: a voice (.au-play), a sound
  // scene's MusicCard ([data-music-card-play]), the prompt chip or the recipe popup's voice art (.listen). The
  // MusicCard draws both of its icons, so it only takes data-playing. The showcase speaker and an unmuted popup clip are
  // the page's other two sounds; starting any one of them silences the rest (hush). The played part of a
  // waveform follows the real playhead, per frame, only while it plays.
  const sound = new Audio()
  sound.preload = 'none'
  let soundRow: HTMLElement | null = null
  let soundRaf = 0
  function rowState(row: HTMLElement | null, playing: boolean) {
    if (!row) return
    row.classList.toggle('is-playing', playing)
    row.toggleAttribute('data-playing', playing)
    const b = row.querySelector<HTMLElement>('.au-play, [data-music-card-play], .listen')
    if (!b) return
    const listen = b.classList.contains('listen')
    b.setAttribute('aria-label', `${playing ? 'Pause' : listen ? 'Listen to' : 'Play'} ${row.dataset.title ?? ''}`)
    if (b.hasAttribute('data-music-card-play')) return
    b.innerHTML = listen ? `${playing ? ICON_PAUSE : ICON_PLAY}<span>${playing ? 'Pause' : 'Listen'}</span>` : playing ? ICON_PAUSE : ICON_PLAY
  }
  function rowProgress(row: HTMLElement, p: number) {
    const k = Math.min(1, Math.max(0, p))
    const done = row.querySelector<SVGElement>('.au-done')
    if (done) done.style.clipPath = `inset(0 ${(100 - k * 100).toFixed(2)}% 0 0)`
    const bar = row.querySelector<HTMLElement>('.listen-bar i, [data-music-card-progress]')
    if (bar) bar.style.transform = `scaleX(${k.toFixed(4)})`
  }
  function soundFrame() {
    soundRaf = 0
    if (!soundRow || sound.paused || disposed) return
    rowProgress(soundRow, sound.currentTime / (sound.duration || Number(soundRow.dataset.dur) || 1))
    soundRaf = requestAnimationFrame(soundFrame)
  }
  function stopSound() {
    if (!soundRow) return
    const row = soundRow
    soundRow = null
    if (!sound.paused) sound.pause()
    rowState(row, false)
    rowProgress(row, 0)
  }
  function soundFailed(err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') return // a newer press took over
    const title = soundRow?.dataset.title
    stopSound()
    if (!disposed) toast(`Couldn’t play ${title || 'this sound'}.`)
  }
  // Silence every sound on the page except `keep`.
  function hush(keep: SoundOwner) {
    if (keep !== 'sound') stopSound()
    if (keep !== 'showcase' && fsAudible) {
      fsAudible = false
      fsSetSound()
      const v = fsVid(fsIdx)
      if (v) v.muted = true
    }
    if (keep !== 'dialog') {
      const v = recipeBody.querySelector('video')
      if (v && !v.muted) v.muted = true
    }
  }
  function toggleRow(row: HTMLElement) {
    if (row === soundRow) {
      if (sound.paused) { hush('sound'); Promise.resolve(sound.play()).catch(soundFailed) } else sound.pause()
      return
    }
    stopSound()
    hush('sound')
    soundRow = row
    sound.src = row.dataset.src ?? ''
    Promise.resolve(sound.play()).catch(soundFailed)
  }
  on(sound, 'play', () => { rowState(soundRow, true); if (!soundRaf) soundRaf = requestAnimationFrame(soundFrame) })
  on(sound, 'pause', () => { if (soundRow && sound.paused) rowState(soundRow, false) })
  on(sound, 'ended', () => { if (soundRow) { rowState(soundRow, false); rowProgress(soundRow, 0) } soundRow = null })

  // ── Clip playback: hover (fine pointer) or pick. Reduced motion never plays. ──
  function playClip(el: Element | null) {
    const v = el?.querySelector<HTMLVideoElement>('video.clip')
    if (!el || !v || reduce) return
    // Older engines return undefined from play(); wrap so both shapes settle the same way.
    Promise.resolve(v.play()).then(() => { if (!disposed) el.classList.add('playing') }).catch(() => {})
  }
  function stopClip(el: Element | null) {
    const v = el?.querySelector<HTMLVideoElement>('video.clip')
    if (!el || !v) return
    if (!v.paused) v.pause()
    el.classList.remove('playing')
    if (v.readyState) v.currentTime = 0
  }
  // Track the card under the pointer instead of trusting enter/leave pairs: the wall moves
  // under a still cursor, and a picked card keeps playing when the pointer leaves it.
  let hoverHost: Element | null = null
  const setHover = (el: Element | null) => {
    if (el === hoverHost) return
    if (hoverHost && !hoverHost.classList.contains('is-picked')) stopClip(hoverHost)
    hoverHost = el
    if (el) playClip(el)
  }
  // Hover counts only once the pointer has really moved. Chrome sends pointerover when cards are laid out under
  // a still pointer, and again each time the drifting wall brings a card under it, so a pointer resting on the
  // wall at load played clips with no input. A real move has a non-zero movementX/Y; after it, the wall
  // drifting under a still cursor plays as before.
  let pointerMoved = false
  const hoverAt = (t: EventTarget | null) => setHover(t instanceof Element ? t.closest('.card, .g-tile') : null)
  on(host, 'pointerover', (e) => { if (pointerMoved && finePointer.matches) hoverAt(e.target) })
  on(host, 'pointerout', (e) => { if (!(e as PointerEvent).relatedTarget) setHover(null) })
  on(window, 'pointermove', (e) => {
    const p = e as PointerEvent
    if (pointerMoved || (!p.movementX && !p.movementY)) return
    pointerMoved = true
    if (finePointer.matches) hoverAt(p.target)
  }, { passive: true })

  // ── Hero: the curved wall ───────────────────────────────────────
  const stage = need('#stage'), ring = need('#ring'), wall = need('#wall'), tip = need('#addedTip')
  const promptEl = need<HTMLTextAreaElement>('#prompt'), send = need<HTMLButtonElement>('#send'), box = need<HTMLFormElement>('#box')
  const source = need('#source'), sourceText = need('#sourceText'), sourceListen = need<HTMLButtonElement>('#sourceListen')
  const typeBtns = $$<HTMLButtonElement>('.type')
  const N = WALL.length
  const DRIFT = 0.16 // cards per second

  let G: WallGeometry = { R: 560, P: 640, step: 1, max: 52, px: 166 }
  const HOLD_MS = 5000 // a click stops the wall for 5s, then it carries on at the same pace (Fish, v42)
  let s = 0
  let spring: { target: number; response: number; damping: number } | null = null
  let sv = 0, driftV = 0, wallOn = true, frameDt = 1 / 60, holdUntil = 0, flatBand = 0
  let dragging = false, justDragged = false, kbdFocus = false
  let picked: Example | null = null, pickedEdited = false
  let typer = 0, last = performance.now()
  let tipTimer: ReturnType<typeof setTimeout> | undefined

  ring.replaceChildren() // idempotent if the page is set up twice (React dev remounts)
  const cards = WALL.map((ex) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'card' + (hasClip(ex) ? ' has-clip' : '') + (ex.type === 'Voice' ? ' is-voice' : '')
    el.tabIndex = -1
    el.setAttribute('aria-label', `Use this prompt: ${ex.title} (${typeLabel(ex.type)})`)
    el.innerHTML = cardInner(ex)
    const v = el.querySelector<HTMLVideoElement>('video.clip')
    const bar = el.querySelector<HTMLElement>('.progress i')
    if (v && bar) on(v, 'timeupdate', () => { bar.style.width = `${(v.currentTime / (v.duration || 1)) * 100}%` })
    on(el, 'click', () => { if (!justDragged) useRecipe(ex, { fromWall: true }) })
    ring.appendChild(el)
    return el
  })

  // You stand inside a cylinder of clips. Cards are sized from the band's height so the
  // outermost one fills it exactly.
  function geometry() {
    const small = smallMQ.matches
    const R = small ? 460 : 560 // cylinder radius
    const P = small ? 520 : 640 // camera distance
    // Reduced motion: the flat row has no band of its own (its height follows its cards), so measuring it again
    // on a resize shrank the cards every time, down to the 140px floor. It keeps the band it went flat with (R5).
    if (!reduce) flatBand = 0
    else if (!flatBand) flatBand = wall.clientHeight
    const band = reduce ? flatBand : wall.clientHeight
    const max = small ? 44 : band < 300 ? 46 : 52
    const gap = small ? 12 : 18
    const grow = P / (P - R * (1 - Math.cos((max * Math.PI) / 180)))
    const ch = Math.max(140, Math.round(band / grow))
    const cw = Math.round(ch * 0.5625) // 9:16
    host.style.setProperty('--cw', `${cw}px`)
    host.style.setProperty('--ch', `${ch}px`)
    G = { R, P, step: (((cw + gap) / R) * 180) / Math.PI, max, px: cw + gap }
    stage.style.perspective = `${P}px`
    // No transform on the ring itself: a parent pushed past the camera (R > P) still renders its
    // children but breaks hit-testing, so each card carries the full move.
    ring.style.transform = ''
  }
  function offset(i: number) {
    let d = (((i - s) % N) + N) % N
    if (d > N / 2) d -= N
    return d
  }
  const cardOn: (boolean | undefined)[] = []
  const cardLift = cards.map(() => 0)
  // One tab stop on the wall (roving tabindex): the front card, or the card a keyboard user is on. Tabbing
  // through every visible card ran in ring order: centre to the right edge, then a jump to the far left.
  // ArrowLeft/ArrowRight turn the wall a card and take focus to the new front card.
  let tabStop = -1
  let focusWanted = -1 // a card the arrows asked for while it was still round the back
  function setTabStop(i: number) {
    if (i === tabStop || i < 0) return
    if (tabStop >= 0) cards[tabStop].tabIndex = -1
    tabStop = i
    cards[i].tabIndex = 0
  }
  const ringIndex = (k: number) => ((Math.round(k) % N) + N) % N
  function layout() {
    if (reduce) return
    for (let i = 0; i < N; i++) {
      const el = cards[i]
      const theta = offset(i) * G.step
      const visible = Math.abs(theta) < G.max
      // Visibility and focus only change at the edges, so they're written only then.
      if (visible !== cardOn[i]) {
        // A card can leave the arc while it still has focus (the wall drifts, or an arrow
        // pushes an edge card around). Move focus to a card that stays visible first.
        // aria-hidden must not land on the control that still has focus.
        if (!visible && el === document.activeElement) {
          const from = offset(i)
          let next: HTMLButtonElement | null = null
          let nextDist = Infinity
          for (let j = 0; j < N; j++) {
            if (j === i) continue
            const d = offset(j)
            if (Math.abs(d * G.step) >= G.max) continue
            const dist = Math.abs(d - from)
            if (dist < nextDist) { next = cards[j]; nextDist = dist }
          }
          next?.focus({ preventScroll: true })
        }
        if (!visible && el === document.activeElement) continue
        cardOn[i] = visible
        el.style.visibility = visible ? 'visible' : 'hidden'
        el.setAttribute('aria-hidden', visible ? 'false' : 'true')
        if (visible && i === focusWanted) { focusWanted = -1; el.focus({ preventScroll: true }) }
        // The picked card drifts on after its hold; its clip rests while it's round the back.
        if (!visible && el.classList.contains('playing')) stopClip(el)
        if (visible && WALL[i] === picked) playClip(el)
      }
      if (!visible) continue // a hidden card doesn't need moving
      // The picked card rises in place over about 150ms rather than popping.
      cardLift[i] += ((WALL[i] === picked ? 1 : 0) - cardLift[i]) * (1 - Math.exp(-frameDt / 0.05))
      const l = cardLift[i]
      const lift = l > 0.001 ? ` translateZ(${(46 * l).toFixed(2)}px) scale(${(1 + 0.04 * l).toFixed(4)})` : ''
      el.style.transform = `translateZ(${G.R}px) rotateY(${-theta}deg) translateZ(${-G.R}px)${lift}`
      el.style.setProperty('--dim', (1 - Math.min(Math.abs(theta) / G.max, 1) * 0.22).toFixed(3))
    }
    if (!wall.contains(document.activeElement)) setTabStop(ringIndex(s))
  }
  // Moves are springs that start from where the wall is and how fast it's going, so fast clicks on ›
  // queue up smoothly and nothing restarts from standstill (damping 1; 0.85 only after a real flick).
  function stepSpring(dt: number) {
    if (!spring) return
    const k = ((2 * Math.PI) / spring.response) ** 2, c = (4 * Math.PI * spring.damping) / spring.response
    for (let t = dt; t > 0; t -= 0.004) { // 4ms substeps keep the integration steady
      const h = Math.min(0.004, t)
      sv += (-k * (s - spring.target) - c * sv) * h
      s += sv * h
    }
    if (Math.abs(s - spring.target) < 0.0008 && Math.abs(sv) < 0.01) { s = spring.target; sv = 0; spring = null; driftV = 0 }
  }
  function springTo(target: number, { response = 0.42, damping = 1, velocity }: { response?: number; damping?: number; velocity?: number } = {}) {
    if (velocity !== undefined) sv = velocity
    else if (!spring) sv = driftV // pick up from the drift, no jolt
    spring = { target, response, damping }
    wake()
  }
  const nextCard = (step: number) => Math.round(spring ? spring.target : s) + step
  // Where a flick lands: project the release velocity with scroll-view deceleration (0.997) and snap
  // to the card nearest that point, not the one nearest the finger. At most 5 cards.
  const throwTarget = (pos: number, v: number) => Math.round(pos + Math.max(-5, Math.min(5, ((v / 1000) * 0.997) / (1 - 0.997))))
  const hold = () => { holdUntil = performance.now() + HOLD_MS }
  function tick(now: number) {
    frame = 0
    // Time-based, so a slow frame doesn't slow the wall down. Only a real gap (a tab switch) is capped.
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    frameDt = dt
    if (disposed || reduce || !wallOn) return // asleep off screen: nothing runs per frame
    if (spring) stepSpring(dt)
    else if (!dragging) {
      // One steady pace (Fish, v42). Hover and a pick don't stop it; only 5s after a click, or while a
      // keyboard user is on it. It stops fast and eases back in.
      const goal = now < holdUntil || kbdFocus || document.hidden ? 0 : DRIFT
      driftV += (goal - driftV) * (1 - Math.exp(-dt / (goal < driftV ? 0.12 : 0.5)))
      s += driftV * dt
    }
    layout()
    frame = requestAnimationFrame(tick)
  }
  function wake() {
    if (frame || disposed || reduce || !wallOn) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  // ── Any recipe on the page fills the hero box ───────────────────
  const clearCue = () => $$('.is-cue').forEach((c) => c.classList.remove('is-cue'))
  // `focusBox`: the recipe was taken from the keyboard (the popup's or the showcase's button), so focus follows it
  // into the box. Left to the dialog, it went back to the gallery tile 6,000px below.
  function useRecipe(ex: Example, { fromWall = false, focusBox = false } = {}) {
    picked = ex
    clearCue()
    pickedEdited = false
    const wi = WALL.indexOf(ex)
    cards.forEach((c, k) => { c.classList.toggle('is-picked', k === wi); if (k !== wi) stopClip(c) })
    // A clicked wall card stops where it is; a pick from elsewhere on the page brings its card round.
    if (wi >= 0 && !reduce) { hold(); if (!fromWall) springTo(s + offset(wi), { response: 0.5 }) }
    if (wi >= 0) playClip(cards[wi])
    setType(ex.type, true)
    setSource(ex)
    typeInto(ex.prompt)
    box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash')
    if (fromWall) {
      showTip()
      keepBoxInView()
    } else {
      need('#ask').scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
      if (focusBox) promptEl.focus({ preventScroll: true })
      toast(`“${ex.title}” is in the box. Change anything, then create.`)
    }
  }
  function clearPick() {
    picked = null
    cards.forEach((c) => { c.classList.remove('is-picked'); stopClip(c) })
    if (soundRow === source) stopSound()
    sourceListen.hidden = true
    source.hidden = true
  }
  // The chip over the prompt says where it came from. A prompt written for a start picture says so, and a
  // voice recipe gets Listen. Its sound plays only when that button is pressed (it sits outside the card,
  // which is a button already), one sound at a time across the page.
  const sourceLabel = (ex: Example, edited: boolean) =>
    `${edited ? 'Edited from' : 'From'} “${ex.title}”${ex.fromPicture ? ` · ${NEEDS_PICTURE.toLowerCase()}` : ''}`
  function setSource(ex: Example) {
    if (soundRow === source) stopSound() // a new source: whatever the chip was playing stops
    source.hidden = false
    sourceText.textContent = sourceLabel(ex, false)
    const src = voiceSrc(ex)
    sourceListen.hidden = !src
    if (src) { source.dataset.src = src; source.dataset.title = ex.title; rowState(source, false) }
  }
  // Typed in at 180 characters a second, but never for longer than 1.2s in all (the team's prompts run to
  // 1,700+ characters). Time-based, so a 120Hz screen types no faster than a 60Hz one. The box takes its final
  // size first (R5), so it doesn't grow line by line while the prompt types in and the page can bring it into
  // view once; it holds four lines and scrolls inside, from the top, so the prompt reads from its first line.
  function typeInto(text: string) {
    cancelAnimationFrame(typer)
    promptEl.value = text
    refresh()
    promptEl.scrollTop = 0
    if (reduce) return
    const total = Math.min(1200, (text.length / 180) * 1000)
    const t0 = performance.now()
    promptEl.value = ''
    const step = (now: number) => {
      const k = Math.ceil(text.length * Math.max(0, Math.min(1, (now - t0) / total)))
      promptEl.value = text.slice(0, k)
      refresh(false)
      typer = k < text.length ? requestAnimationFrame(step) : 0
    }
    typer = requestAnimationFrame(step)
  }
  // After a pick on the wall, bring the whole box into view if its type pills ended up below the screen (R5; it
  // was phones only). The pill's pulse is the pick's feedback, so it has to be seen. Short laptop screens scroll
  // 40–60px; 1440×900 doesn't move.
  function keepBoxInView() {
    const types = $('.types')
    if (types && types.getBoundingClientRect().bottom > innerHeight) box.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }
  function showTip() {
    if (reduce) return
    cancel(tipTimer)
    tip.classList.add('show')
    tipTimer = later(() => tip.classList.remove('show'), 1700)
  }
  function setType(type: string, fromPick = false) {
    typeBtns.forEach((b) => {
      const isOn = b.dataset.type === type
      b.setAttribute('aria-checked', isOn ? 'true' : 'false')
      if (isOn && fromPick) { b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse') }
    })
  }
  const currentType = () => (typeBtns.find((b) => b.getAttribute('aria-checked') === 'true') || typeBtns[0])?.dataset.type ?? 'Video'
  // The box holds four lines of prompt, then scrolls inside (R5; the CSS max-height says the same). `fit` false:
  // leave the height alone (typeInto has already sized the box).
  function refresh(fit = true) {
    if (fit) {
      promptEl.style.height = 'auto'
      promptEl.style.height = Math.min(promptEl.scrollHeight, BOX_LINES) + 'px'
    }
    send.disabled = !promptEl.value.trim()
  }
  on(promptEl, 'input', () => {
    cancelAnimationFrame(typer)
    if (picked && !pickedEdited) { pickedEdited = true; sourceText.textContent = sourceLabel(picked, true) }
    if (!promptEl.value.trim() && picked) clearPick()
    refresh()
  })
  on(promptEl, 'keydown', (e) => {
    const k = e as KeyboardEvent
    if (k.key === 'Enter' && !k.shiftKey && !k.isComposing) { k.preventDefault(); if (!send.disabled) box.requestSubmit() }
  })
  on(need('#clearSource'), 'click', () => { cancelAnimationFrame(typer); clearPick(); promptEl.value = ''; refresh(); promptEl.focus() })
  on(sourceListen, 'click', () => toggleRow(source))
  typeBtns.forEach((b, i) => {
    on(b, 'click', () => setType(b.dataset.type ?? 'Video'))
    on(b, 'keydown', (e) => {
      const k = (e as KeyboardEvent).key
      if (k !== 'ArrowRight' && k !== 'ArrowLeft') return
      const n = typeBtns[(i + (k === 'ArrowRight' ? 1 : typeBtns.length - 1)) % typeBtns.length]
      setType(n.dataset.type ?? 'Video')
      n.focus()
    })
  })

  on(need('#prev'), 'click', () => { springTo(nextCard(-1)); hold() })
  on(need('#next'), 'click', () => { springTo(nextCard(1)); hold() })
  // Keyboard users get a still wall while they're on it; the focus a mouse click leaves behind doesn't count.
  const byKeyboard = (el: Element) => { try { return el.matches(':focus-visible') } catch { return false } }
  on(wall, 'focusin', (e) => {
    kbdFocus = byKeyboard(e.target as Element)
    if (!reduce) setTabStop(cards.indexOf(e.target as HTMLButtonElement))
  })
  on(wall, 'focusout', () => { kbdFocus = false })
  on(wall, 'keydown', (e) => {
    const k = e as KeyboardEvent
    if (reduce || (k.key !== 'ArrowRight' && k.key !== 'ArrowLeft')) return
    k.preventDefault()
    const target = nextCard(k.key === 'ArrowRight' ? 1 : -1)
    springTo(target)
    hold()
    if (!cards.includes(k.target as HTMLButtonElement)) return
    const i = ringIndex(target)
    if (cardOn[i]) { focusWanted = -1; cards[i].focus({ preventScroll: true }) } else focusWanted = i
  })
  let drag: { x: number; s0: number; id: number; moved: boolean; hist: [number, number][] } | null = null
  on(stage, 'pointerdown', (e) => {
    const p = e as PointerEvent
    if (reduce || p.button !== 0) return
    drag = { x: p.clientX, s0: s, id: p.pointerId, moved: false, hist: [[p.timeStamp, s]] }
    spring = null; sv = 0; driftV = 0 // grabbed mid-flight, it stops under your finger
    wake()
  })
  on(stage, 'pointermove', (e) => {
    const p = e as PointerEvent
    if (!drag || p.pointerId !== drag.id) return
    const dx = p.clientX - drag.x
    if (!drag.moved && Math.abs(dx) > 6) {
      drag.moved = true
      dragging = true
      stage.classList.add('is-dragging')
      stage.setPointerCapture(p.pointerId)
    }
    if (drag.moved) {
      s = drag.s0 - dx / G.px
      drag.hist.push([p.timeStamp, s])
      if (drag.hist.length > 8) drag.hist.shift()
    }
  })
  const endDrag = (e: Event) => {
    const p = e as PointerEvent
    if (!drag || p.pointerId !== drag.id) return
    if (drag.moved) {
      justDragged = true
      later(() => { justDragged = false }, 0)
      // Release velocity (cards a second) from the last 100ms of movement; a pause before letting go
      // means no throw, and a cancelled drag (the page took over the scroll) just settles.
      const now = p.timeStamp || performance.now()
      const recent = drag.hist.filter(([t]) => now - t < 100)
      let v = 0
      if (recent.length > 1 && p.type !== 'pointercancel') {
        const [t0, a] = recent[0], [t1, b] = recent[recent.length - 1]
        if (t1 > t0) v = (b - a) / ((t1 - t0) / 1000)
      }
      springTo(throwTarget(s, v), { velocity: v, response: 0.5, damping: Math.abs(v) > 1.5 ? 0.85 : 1 })
      hold()
    }
    dragging = false
    drag = null
    stage.classList.remove('is-dragging')
  }
  on(stage, 'pointerup', endDrag)
  on(stage, 'pointercancel', endDrag)

  // ── Headline word: typed out, held, deleted, next word. Reduced motion swaps instantly. ──
  // Each word shows the tag on the nearest matching example, when it's in view. It doesn't turn the
  // wall: that made the pace surge every few seconds (Fish, v42).
  function cueHero(word: string) {
    clearCue()
    const ids = CUE[word]
    if (!ids || picked || reduce || document.hidden || !wallOn) return
    const idxs = ids.map((id) => WALL.findIndex((e) => e.id === id)).filter((k) => k >= 0)
    if (!idxs.length) return
    const wi = idxs.reduce((b, k) => (Math.abs(offset(k)) < Math.abs(offset(b)) ? k : b))
    if (Math.abs(offset(wi) * G.step) < G.max) cards[wi].classList.add('is-cue')
  }
  const rot = need('#rot')
  const rotText = need('.rot-text')
  const wait = (ms: number) => new Promise<void>((r) => later(r, ms))
  const whenVisible = () => (document.hidden
    ? new Promise<void>((r) => document.addEventListener('visibilitychange', () => r(), { once: true, signal }))
    : null)
  async function typewriter() {
    const HOLD = 2000, TYPE = 85, ERASE = 42, GAP = 280
    let w = 0
    while (!disposed) {
      await wait(HOLD)
      await whenVisible()
      if (disposed) return
      const next = WORDS[(w + 1) % WORDS.length]
      if (reduce) { w = (w + 1) % WORDS.length; rotText.textContent = next; continue }
      rot.classList.add('typing')
      for (let t = rotText.textContent ?? ''; t.length; ) { t = t.slice(0, -1); rotText.textContent = t; await wait(ERASE); if (disposed) return }
      await wait(GAP)
      for (let k = 1; k <= next.length; k++) { rotText.textContent = next.slice(0, k); await wait(TYPE + Math.random() * 60 - 20); if (disposed) return }
      w = (w + 1) % WORDS.length
      rot.classList.remove('typing')
      cueHero(next)
    }
  }
  void typewriter()

  // ── In-view clip playback (generalised from the v40 video band) ──
  // Clips play muted only while they're at least half on screen, and only once they've stayed there
  // 180ms, so flicking past doesn't start downloads. Never on load (see `armed`). `max` at most, the
  // most visible first. Reduced motion never plays (playClip checks).
  function inViewPlay(root: Element, max: () => number) {
    const hosts = [...root.querySelectorAll<HTMLElement>('.has-clip')]
    const seen = new Map<Element, number>(), since = new Map<Element, number>()
    let paused = false
    let recheck: ReturnType<typeof setTimeout> | undefined
    const holdClip = (h: Element) => {
      const v = h.querySelector<HTMLVideoElement>('video.clip')
      if (v && !v.paused) v.pause()
      h.classList.remove('playing')
    }
    // Armed: what's already in view starts its 180ms wait from the gesture, so a first flick down past the
    // studio doesn't start its clips either.
    onArm(() => {
      const now = performance.now()
      hosts.forEach((h) => { if ((seen.get(h) ?? 0) >= 0.5) since.set(h, now) })
      cancel(recheck)
      recheck = later(sync, 200)
    })
    function sync() {
      if (disposed) return
      const now = performance.now()
      const playing = reduce || paused || !armed ? [] : hosts
        .filter((h) => (seen.get(h) ?? 0) >= 0.5 && now - (since.get(h) ?? now) >= 180)
        .sort((a, b) => (seen.get(b) ?? 0) - (seen.get(a) ?? 0))
        .slice(0, max())
      hosts.forEach((h) => (playing.includes(h) ? playClip(h) : holdClip(h)))
    }
    if (hosts.length) {
      const io = watch((entries) => {
        entries.forEach((en) => {
          const r = en.isIntersecting ? en.intersectionRatio : 0
          if (r >= 0.5 && !((seen.get(en.target) ?? 0) >= 0.5)) since.set(en.target, performance.now())
          if (r < 0.5) since.delete(en.target)
          seen.set(en.target, r)
        })
        sync()
        cancel(recheck)
        recheck = later(sync, 200) // the 180ms guard has passed by then
      }, { threshold: [0, 0.5, 0.75, 1] })
      hosts.forEach((h) => io.observe(h))
    }
    return {
      hosts,
      sync,
      get paused() { return paused },
      setPaused(p: boolean) { paused = p; sync() },
      stop() { hosts.forEach(holdClip) },
    }
  }

  // ── Studios (R4): numbered cards in all three sections ──────────
  const players: { toggle: HTMLButtonElement; player: ReturnType<typeof inViewPlay>; show: () => void }[] = []
  // Start free carries the section's first example to the sign-up page, the way a wall card fills the box.
  function startFromStudio(studio: StudioName, slotId: StudioSlotId) {
    const type = STUDIO_TYPE[studio]
    const items = STUDIO[slotId]?.items ?? []
    const ex = studio === 'audio' ? items[0] : items.find((it) => it.text)
    const prompt = ex?.text ? opening(ex) : ''
    setType(type)
    if (ex && prompt) {
      cancelAnimationFrame(typer)
      clearPick()
      promptEl.value = prompt
      source.hidden = false
      sourceText.textContent = `From “${ex.title}”`
      refresh()
    }
    goSignUp()
  }
  $$('.vstudio').forEach((sec) => {
    const name = sec.dataset.studio as StudioName | undefined
    const studioCards = [...sec.querySelectorAll<HTMLElement>('.vc-card')]
    studioCards.forEach((card) => {
      const id = card.dataset.slot as StudioSlotId | undefined
      const slot = id ? STUDIO[id] : undefined
      const demo = card.querySelector<HTMLElement>('.vc-demo')
      if (!id || !slot || !demo || demo.querySelector('[data-music-card]')) return // Sound's MusicCards are React's (Landing.tsx)
      if (slot.kind !== 'audio' && demo.firstElementChild) return // rendered on the server (studioPanel)
      demo.innerHTML = slot.kind === 'audio' ? audioPanel(id, slot) : `<div class="st-panel">${framePanel(slot)}</div>`
    })
    on(sec, 'click', (e) => {
      const b = (e.target as Element).closest('.au-play, .vo-face, [data-music-card]')
      const row = b?.closest<HTMLElement>('.au-row, .vo, [data-music-card]')
      if (row) toggleRow(row)
    })
    const start = sec.querySelector<HTMLElement>('.st-start')
    const first = studioCards[0]?.dataset.slot as StudioSlotId | undefined
    if (start && name && first) on(start, 'click', (e) => { if (newTab(e)) return; e.preventDefault(); startFromStudio(name, first) })
    const toggle = sec.querySelector<HTMLButtonElement>('.vc-toggle')
    const grid = sec.querySelector('.vc-grid')
    if (!toggle || !grid) return
    // R5: every clip in view on a laptop (six in the Video studio, about 2.3MB in all; slow camera moves). With a cap
    // of 3, V1's three panes took every slot and V2 and V3 almost never played, and V3's two panes only make their
    // point together: the same shot, then the one that carries on. Phones keep one at a time.
    const player = inViewPlay(grid, () => (smallMQ.matches ? 1 : 6))
    const paint = () => {
      toggle.innerHTML = player.paused ? ICON_PLAY : ICON_PAUSE
      toggle.setAttribute('aria-label', player.paused ? 'Play videos' : 'Pause videos')
    }
    const show = () => { toggle.hidden = !player.hosts.length || reduce }
    show()
    paint()
    on(toggle, 'click', () => { player.setPaused(!player.paused); paint() })
    players.push({ toggle, player, show })
  })

  // ── Image studio hover cards (ENG-1408) ─────────────────────────
  // One card active at a time per pointer: a mouse makes it active 120ms after it moves onto the card (a page
  // scrolling under a still pointer doesn't count) and leaving puts it back; Tab does the same; on a phone the
  // card you swipe to is active once it's 60% in view for 180ms after the first gesture. Nothing is dimmed, and
  // the frame never moves or resizes. Reduced motion: the active pose shows at once.
  const imgSec = $('#studio-image')
  if (imgSec) {
    const icards = [...imgSec.querySelectorAll<HTMLElement>('.vc-card')].filter((c) => c.querySelector('.ih'))
    const kind = (c: HTMLElement) => c.querySelector<HTMLElement>('.ih')?.dataset.ih
    const restLine = new Map(icards.map((c) => [c, c.querySelector('.ih-line')?.textContent ?? '']))
    const setLine = (c: HTMLElement, s: string) => { const l = c.querySelector('.ih-line'); if (l && l.textContent !== s) l.textContent = s }
    const pickTile = (c: HTMLElement, k: number) => {
      c.querySelectorAll<HTMLElement>('.ih-pick').forEach((b, i) => { b.classList.toggle('is-picked', i === k); b.setAttribute('aria-pressed', i === k ? 'true' : 'false') })
      c.dataset.pick = String(k)
      setLine(c, IMAGE_CARDS.i1.lines[k] ?? '')
    }
    const wipe = (c: HTMLElement) => c.querySelector<HTMLElement>('.ih-wipe')
    const setX = (c: HTMLElement, x: number, animate: boolean) => {
      const w = wipe(c)
      if (!w) return
      x = Math.max(0, Math.min(100, x))
      w.classList.toggle('is-anim', animate && !reduce)
      w.style.setProperty('--ih-x', `${x}%`)
      w.setAttribute('aria-valuenow', String(Math.round(x)))
      w.setAttribute('aria-valuetext', x <= 0 ? 'Before only' : x >= 100 ? 'Changed picture only' : `${Math.round(x)}% changed picture`)
      c.dataset.x = String(x)
    }
    const armedAt = new Map<HTMLElement, number>()
    const setActive = (c: HTMLElement, onNow: boolean) => {
      if (c.classList.contains('is-active') === onNow) return
      c.classList.toggle('is-active', onNow)
      const k = kind(c)
      if (onNow) {
        // The picture under the mouse, if any: entering the card on the third picture rings the third, not the first.
        if (k === 'make') pickTile(c, Math.max(0, [...c.querySelectorAll('.ih-pick')].findIndex((b) => b.matches(':hover'))))
        if (k === 'retouch') { armedAt.set(c, performance.now() + 300); setX(c, finePointer.matches ? 55 : 100, true) }
      } else {
        if (k === 'make') {
          c.querySelectorAll<HTMLElement>('.ih-pick').forEach((b) => { b.classList.remove('is-picked'); b.setAttribute('aria-pressed', 'false') })
          setLine(c, restLine.get(c) ?? '')
        }
        if (k === 'retouch') setX(c, 0, true)
      }
    }
    const only = (c: HTMLElement) => icards.forEach((o) => setActive(o, o === c))
    const intent = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
    icards.forEach((c) => {
      on(c, 'pointermove', (e) => {
        if ((e as PointerEvent).pointerType !== 'mouse' || !finePointer.matches || c.classList.contains('is-active') || intent.has(c)) return
        intent.set(c, later(() => { intent.delete(c); if (c.matches(':hover')) setActive(c, true) }, 120))
      })
      on(c, 'pointerleave', (e) => {
        if ((e as PointerEvent).pointerType !== 'mouse') return
        cancel(intent.get(c)); intent.delete(c)
        if (!c.contains(document.activeElement)) setActive(c, false)
      })
      on(c, 'focusin', () => setActive(c, true))
      on(c, 'focusout', (e) => { if (!c.contains((e as FocusEvent).relatedTarget as Node | null) && !c.matches(':hover')) setActive(c, false) })
      on(c, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') setActive(c, false) })
      on(c, 'click', () => { if (!c.classList.contains('is-active')) only(c) })
      // Make: hover, tap or Tab to a picture keeps it.
      c.querySelectorAll<HTMLElement>('.ih-pick').forEach((b, k) => {
        on(b, 'pointerenter', (e) => { if ((e as PointerEvent).pointerType === 'mouse' && c.classList.contains('is-active') && c.dataset.pick !== String(k)) pickTile(c, k) })
        on(b, 'click', () => { if (!c.classList.contains('is-active')) only(c); pickTile(c, k) })
        on(b, 'focus', () => { setActive(c, true); if (c.dataset.pick !== String(k)) pickTile(c, k) })
      })
      // Retouch: the line follows the mouse, the arrow keys move it, a tap switches before and after.
      const w = wipe(c)
      if (w) {
        let downX = 0
        on(w, 'pointermove', (e) => {
          const pe = e as PointerEvent
          if (pe.pointerType !== 'mouse' || !c.classList.contains('is-active') || performance.now() < (armedAt.get(c) ?? 0)) return
          const r = w.getBoundingClientRect()
          setX(c, ((pe.clientX - r.left) / r.width) * 100, false)
        })
        on(w, 'pointerdown', (e) => { downX = (e as PointerEvent).clientX })
        on(w, 'pointerup', (e) => {
          const pe = e as PointerEvent
          if (pe.pointerType === 'mouse' || !c.classList.contains('is-active') || Math.abs(pe.clientX - downX) > 8 || performance.now() < (armedAt.get(c) ?? 0)) return
          setX(c, Number(c.dataset.x ?? 0) >= 50 ? 0 : 100, true)
        })
        on(w, 'keydown', (e) => {
          const step = ({ ArrowLeft: -10, ArrowRight: 10, Home: -100, End: 100 } as Record<string, number>)[(e as KeyboardEvent).key]
          if (step === undefined) return
          e.preventDefault()
          setActive(c, true)
          setX(c, Number(c.dataset.x ?? 0) + step, true)
        })
      }
    })
    // Phones: the card you swipe to.
    const ratios = new Map<Element, number>()
    let phoneTimer: ReturnType<typeof setTimeout> | undefined
    const phoneCheck = () => {
      if (finePointer.matches || !armed) return
      // The most visible card at 60% or more; on a tie (a tablet shows two or three whole) the first, which is
      // the one the row snapped to.
      let best: HTMLElement | undefined
      let r = 0
      for (const c of icards) { const v = ratios.get(c) ?? 0; if (v >= 0.6 && v > r) { r = v; best = c } }
      const pick = best
      cancel(phoneTimer)
      phoneTimer = later(() => { if (pick) only(pick); else icards.forEach((c) => setActive(c, false)) }, 180)
    }
    const cio = watch((entries) => { entries.forEach((en) => ratios.set(en.target, en.isIntersecting ? en.intersectionRatio : 0)); phoneCheck() }, { threshold: [0, 0.3, 0.6, 0.8, 1] })
    icards.forEach((c) => cio.observe(c))
    onArm(phoneCheck)
    // Below 10% in view, every card goes back to rest.
    watch(([en]) => { if (!en || en.intersectionRatio < 0.1) icards.forEach((c) => setActive(c, false)) }, { threshold: [0, 0.1] }).observe(imgSec)
  }

  // ── Use cases: the scroll-driven showcase ───────────────────────
  // One card pinned for about 60vh of scroll per use case. Scroll is the only source of truth: a pill
  // (or an arrow key) scrolls to its segment. Clips load only once the section is a screen away, play
  // only while it's on screen, and can be paused; sound needs the viewer's own tap.
  const fs = need('#casesShow'), fsMedia = need('#fsMedia'), fsList = need('#fsList'), fsCount = need('#fsCount')
  const fsToggle = need<HTMLButtonElement>('#fsToggle'), fsSound = need<HTMLButtonElement>('#fsSound')
  const FSN = FEATURES.length
  const two = (n: number) => String(n).padStart(2, '0')
  let fsIdx = -1, fsTick = 0, fsInView = false, fsSeen = false, fsNear = false, fsPaused = false, fsAudible = false
  fs.style.setProperty('--fs-n', String(FSN))
  fsMedia.innerHTML = FEATURES.map(featureLayer).join('')
  fsList.innerHTML = FEATURES.map((f, i) => `<li class="fs-item">
    <button type="button" class="fs-pill" data-i="${i}">${esc(f.title)}</button>
    <div class="fs-body" inert><div class="fs-body-in"><p>${esc(f.description)}</p>${f.cta ? `<button type="button" class="pill fs-cta" data-i="${i}">Use this recipe</button>` : `<p class="fs-need">${NEEDS_PICTURE}</p>`}</div></div>
    <span class="fs-prog" aria-hidden="true"><i></i></span>
  </li>`).join('')
  const fsItems = [...fsList.children] as HTMLElement[]
  const fsLayers = [...fsMedia.children] as HTMLElement[]
  // Closed pills keep their own width, so the width can animate to the open card's.
  function fsMeasure() {
    const probe = document.createElement('span')
    probe.className = 'fs-pill'
    probe.style.cssText = 'position:absolute;visibility:hidden;width:auto;left:-9999px'
    fsList.appendChild(probe)
    fsItems.forEach((li, i) => { probe.textContent = FEATURES[i].title; li.style.setProperty('--pw', `${Math.ceil(probe.getBoundingClientRect().width)}px`) })
    probe.remove()
  }
  fsMeasure()
  document.fonts?.ready.then(() => { if (!disposed) fsMeasure() })
  const fsVid = (i: number) => fsLayers[i]?.querySelector<HTMLVideoElement>('video') ?? null
  // Loads only once the section is near (fsNear, a screen away) and the visitor has done something (armed): on a
  // portrait monitor the section is near at load, so fsNear alone wasn't enough.
  function fsLoad(i: number) {
    const v = fsVid(i)
    if (!v || v.getAttribute('src') || reduce || !fsNear || !armed || !v.dataset.src) return
    v.src = v.dataset.src
    v.preload = 'metadata'
  }
  function fsPlay() {
    const v = fsVid(fsIdx)
    if (!v || reduce || fsPaused || !fsInView || !armed) return
    fsLoad(fsIdx)
    // Muted unless this use case carries sound and the viewer asked for it. Browsers only allow
    // audible playback after a gesture, and the sound button is that gesture.
    v.muted = !(fsAudible && FEATURES[fsIdx].sound)
    // Retry muted only when the browser refused sound on the clip that's still current. A pause() that cuts off
    // a play() still buffering rejects it too (AbortError: the 700ms fade-out, or the section leaving the screen),
    // and retrying that left a clip looping off screen.
    const i = fsIdx
    Promise.resolve(v.play()).catch((err: unknown) => {
      if ((err instanceof DOMException && err.name === 'AbortError') || disposed || fsIdx !== i || !fsInView || fsPaused) return
      v.muted = true
      Promise.resolve(v.play()).catch(() => {})
    })
  }
  function fsPauseAll() { fsLayers.forEach((_, i) => { const v = fsVid(i); if (v) { if (!v.paused) v.pause(); v.muted = true } }) }
  function fsSetToggle() {
    fsToggle.innerHTML = fsPaused ? ICON_PLAY : ICON_PAUSE
    fsToggle.setAttribute('aria-label', fsPaused ? 'Play videos' : 'Pause videos')
  }
  function fsSetSound() {
    fsSound.innerHTML = fsAudible ? ICON_SOUND : ICON_MUTED
    fsSound.setAttribute('aria-pressed', fsAudible ? 'true' : 'false')
    fsSound.setAttribute('aria-label', fsAudible ? 'Turn sound off' : 'Turn sound on')
  }
  function fsActivate(i: number) {
    const prev = fsIdx
    fsIdx = i
    fsItems.forEach((li, k) => {
      const isOn = k === i
      li.classList.toggle('on', isOn)
      const b = li.querySelector('.fs-pill')
      if (isOn) b?.setAttribute('aria-current', 'true')
      else b?.removeAttribute('aria-current')
      const body = li.querySelector<HTMLElement>('.fs-body')
      if (body) body.inert = !isOn
    })
    fsLayers.forEach((L, k) => { L.classList.toggle('on', k === i); L.inert = k !== i })
    fsCount.textContent = `${two(i + 1)} / ${two(FSN)}`
    fsToggle.hidden = !fsVid(i) || reduce // nothing moving, nothing to pause
    fsSound.hidden = !FEATURES[i].sound || !fsVid(i) || reduce
    fsLoad(i)
    fsLoad(i + 1)
    const v = fsVid(i)
    if (v && v.readyState) v.currentTime = 0
    fsPlay()
    // Two use cases carry sound, so the outgoing one goes quiet at once and only its picture finishes the
    // fade (one sound at a time); its clip pauses once the fade is over.
    if (prev >= 0 && prev !== i) {
      const out = fsVid(prev)
      if (out) out.muted = true
      later(() => { if (fsIdx !== prev) fsVid(prev)?.pause() }, 700)
    }
  }
  const fsTrack = () => fs.offsetHeight - innerHeight
  function fsUpdate() {
    fsTick = 0
    const rect = fs.getBoundingClientRect()
    fsCheckView(rect)
    const track = fsTrack()
    const p = track > 0 ? Math.min(1, Math.max(0, -rect.top / track)) : 0
    const raw = p * FSN
    let i = Math.min(FSN - 1, Math.floor(raw))
    // Hysteresis at the seams: the use case changes only once you're 6% into the next one, so
    // stopping right on a boundary never flickers between two.
    if (fsIdx >= 0 && i === fsIdx + 1 && raw - i < 0.06) i = fsIdx
    if (fsIdx >= 0 && i === fsIdx - 1 && fsIdx - raw < 0.06) i = fsIdx
    if (i !== fsIdx) fsActivate(i)
    const bar = fsItems[i]?.querySelector<HTMLElement>('.fs-prog i')
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, raw - i)).toFixed(3)})`
  }
  const fsSchedule = () => { if (!fsTick) fsTick = requestAnimationFrame(fsUpdate) }
  on(window, 'scroll', fsSchedule, { passive: true })
  on(window, 'resize', fsSchedule)
  function fsGo(i: number) {
    const top = scrollY + fs.getBoundingClientRect().top + ((i ? i + 0.1 : 0) * fsTrack()) / FSN + 1 // land clear of the seam
    scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' })
  }
  on(fsList, 'click', (e) => {
    const target = e.target as Element
    const cta = target.closest<HTMLElement>('.fs-cta')
    if (cta) { useRecipe(FEATURES[Number(cta.dataset.i)].ex, { focusBox: (e as MouseEvent).detail === 0 }); return }
    const b = target.closest<HTMLElement>('.fs-pill')
    if (b && Number(b.dataset.i) !== fsIdx) fsGo(Number(b.dataset.i))
  })
  on(fs, 'keydown', (e) => {
    const k = e as KeyboardEvent
    if ((k.key !== 'ArrowDown' && k.key !== 'ArrowUp') || !(k.target as Element).closest('.fs-list')) return
    k.preventDefault()
    const n = Math.min(FSN - 1, Math.max(0, fsIdx + (k.key === 'ArrowDown' ? 1 : -1)))
    fsGo(n)
    fsItems[n].querySelector<HTMLElement>('.fs-pill')?.focus({ preventScroll: true })
  })
  on(fsSound, 'click', () => {
    fsAudible = !fsAudible
    if (fsAudible) hush('showcase') // one sound at a time
    fsSetSound()
    const v = fsVid(fsIdx)
    if (v) { v.muted = !fsAudible; if (fsAudible) fsPlay() }
  })
  on(fsToggle, 'click', () => {
    fsPaused = !fsPaused
    fsSetToggle()
    if (fsPaused) fsPauseAll()
    else fsPlay()
  })
  fsSetToggle()
  fsSetSound()
  // Nothing loads until the section is close; everything pauses when it leaves the screen.
  const fsLoadNear = () => { if (fsNear) { fsLoad(Math.max(0, fsIdx)); fsLoad(Math.max(0, fsIdx) + 1) } }
  watch(([en]) => { fsNear = !!en?.isIntersecting; fsLoadNear() }, { rootMargin: '100% 0px' }).observe(fs)
  // On screen means the observer sees the section and at least 2px of it shows. Scrolling can stop with a
  // sub-pixel sliver of it at the screen's edge, which the observer still counts as in view, so the speaker stayed
  // on and Spice souk kept sounding while the gallery filled the screen. The 2px is measured on every scroll frame
  // (fsUpdate) and on each observer change. fsSeen is the observer's view.
  function fsCheckView(rect = fs.getBoundingClientRect()) {
    const isOn = fsSeen && Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0) >= 2
    if (isOn === fsInView) return
    fsInView = isOn
    if (isOn) { fsPlay(); return }
    fsPauseAll()
    // Leaving the section mutes everything, the speaker setting too: coming back starts muted (R5; it stayed on,
    // and two use cases have sound).
    if (fsAudible) { fsAudible = false; fsSetSound() }
  }
  watch(([en]) => { fsSeen = !!en?.isIntersecting; fsCheckView() }).observe(fs)
  onArm(() => { fsLoadNear(); fsPlay() })
  fsUpdate()

  // ── Gallery: one tight wall that grows as you scroll ────────────
  const masonry = need('#masonry')
  const moreWrap = need('.made-more')
  const GALLERY = GALLERY_ORDER.map((id) => BY_ID[id]).filter((ex): ex is Example => !!ex && hasMedia(ex))
  const galleryCols = () => { const w = masonry.clientWidth || innerWidth; return w < 560 ? 2 : Math.min(5, Math.max(3, Math.floor(w / 230))) }
  let gCols = 0, gShown = 0
  function addBand() {
    let size = gCols === 2 ? 8 : gCols * 2
    // Don't leave a stray tile for a band of its own: fold a short remainder into this one.
    if (GALLERY.length - gShown - size < gCols) size = GALLERY.length - gShown
    const batch = GALLERY.slice(gShown, gShown + size)
    if (batch.length) {
      masonry.insertAdjacentHTML('beforeend', galleryHTML(batch, gCols))
      gShown += batch.length
    }
    if (gShown >= GALLERY.length) moreWrap.classList.add('in')
  }
  function drawGallery() {
    gCols = galleryCols()
    masonry.style.setProperty('--g-cols', String(gCols))
    masonry.innerHTML = ''
    gShown = 0
    moreWrap.classList.toggle('in', reduce)
    addBand()
  }
  drawGallery()
  // The button sits just under the wall, so it doubles as the "you've reached the end" marker.
  watch((es) => es.forEach((en) => { if (en.isIntersecting) addBand() }), { rootMargin: '240px' }).observe(moreWrap)

  // ── Recipe dialog ───────────────────────────────────────────────
  const recipeDlg = need<HTMLDialogElement>('#recipe'), recipeBody = need('#recipeBody')
  function recipeArt(ex: Example) {
    const m = EXAMPLE_MEDIA[ex.id]
    // A voice keeps its still strokes and gets Listen: it plays only when pressed, one sound at a time,
    // and the 2px line along the bottom follows the real playhead.
    if (ex.type === 'Voice') {
      return posterLayers(ex, { clip: false })
        + (voiceSrc(ex) ? '<button type="button" class="listen r-listen"></button><span class="listen-bar" aria-hidden="true"><i></i></span>' : '')
    }
    if (!m?.poster) return posterLayers(ex, { clip: false })
    if (m.clip) return `<video class="r-media" src="${m.clip}" poster="${m.poster}" controls muted loop playsinline${reduce ? '' : ' autoplay'}></video>`
    return `<img class="r-media" src="${m.poster}" alt="${esc(ex.title)}">`
  }
  // The Model row: the model production lists, or the example's own credit, with how it was put together
  // when it joins two outputs. No row when no model is listed.
  function modelRow(ex: Example) {
    const model = ex.credit ? ex.credit.replace(/^Made on /, '') : ex.model
    if (!model) return ''
    return `<dt>Model</dt><dd>${esc(model)}${ex.derived ? `<span class="r-derived">${esc(ex.derived)}</span>` : ''}</dd>`
  }
  function openRecipe(ex: Example) {
    const src = voiceSrc(ex)
    recipeBody.innerHTML = `
      <div class="r-art${ex.type === 'Voice' ? ' is-voice' : ''}"${src ? ` data-src="${esc(src)}" data-title="${esc(ex.title)}"` : ''}>${recipeArt(ex)}</div>
      <div class="r-body">
        <p class="r-kicker">${esc(typeLabel(ex.tag))}</p>
        <h2 id="recipeTitle">${esc(ex.title)}</h2>
        <div class="r-meta"><span>${typeLabel(ex.type)}</span>${ex.ratio === 'Audio' ? '' : `<span>${ex.ratio}</span>`}${ex.type === 'Image' ? '' : `<span>${esc(ex.len)}</span>`}</div>
        <div><div class="r-label">Prompt</div><p class="r-prompt"></p></div>
        ${ex.voiceover ? `<div><div class="r-label">Voiceover · ${esc(ex.voiceover.voice)}</div><p class="r-prompt r-script"></p></div>` : ''}
        <dl class="r-grid">
          ${modelRow(ex)}
          <dt>Cost</dt><dd>Shown before you create</dd>
        </dl>
        <div class="r-actions">
          ${ex.fromPicture ? `<p class="r-need">${NEEDS_PICTURE}</p>` : '<button class="pill" type="button" data-use>Use this recipe</button>'}
          <button class="pill ghost" type="button" data-soon="Explore">More like this</button>
        </div>
      </div>`
    const p = recipeBody.querySelector('.r-prompt')
    if (p) p.textContent = ex.prompt
    const script = recipeBody.querySelector('.r-script')
    if (script && ex.voiceover) script.textContent = `“${ex.voiceover.script}”`
    recipeBody.querySelector('[data-use]')?.addEventListener('click', (e) => { recipeDlg.close(); useRecipe(ex, { focusBox: (e as MouseEvent).detail === 0 }) }, { signal })
    const art = recipeBody.querySelector<HTMLElement>('.r-art')
    const listen = recipeBody.querySelector('.r-listen')
    if (art && listen) { rowState(art, false); listen.addEventListener('click', () => toggleRow(art), { signal }) }
    // The popup clip starts muted; if someone turns its sound up, every other sound stops (one at a time).
    const clipEl = recipeBody.querySelector('video')
    if (clipEl) clipEl.addEventListener('volumechange', () => { if (!clipEl.muted && clipEl.volume > 0) hush('dialog') }, { signal })
    recipeDlg.showModal()
    // A new recipe opens at its top, not where the last one was left (R5). After showModal: a closed dialog has
    // no box, so the reset would be ignored and the old offset restored.
    recipeBody.scrollTop = 0
  }
  on(host, 'click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('.g-tile')
    const ex = t?.dataset.id ? BY_ID[t.dataset.id] : undefined
    if (ex) openRecipe(ex)
  })
  on(need('#closeRecipe'), 'click', () => recipeDlg.close())
  on(recipeDlg, 'close', () => {
    const v = recipeBody.querySelector('video')
    if (v && !v.paused) v.pause()
    if (soundRow && recipeBody.contains(soundRow)) stopSound() // closing the popup stops its voice
  })
  on(recipeDlg, 'click', (e) => { if (e.target === recipeDlg) recipeDlg.close() })

  // ── FAQ ─────────────────────────────────────────────────────────
  let hashId = ''
  try { hashId = decodeURIComponent(location.hash.slice(1)) } catch { /* a malformed hash just isn't followed */ }
  const hashMissed = !!hashId && !document.getElementById(hashId)
  need('#qs').innerHTML = FAQS.map((f) => `<details${f.id ? ` id="${f.id}"` : ''}><summary>${esc(f.q)}</summary><div class="a"><p>${esc(f.a)}</p></div></details>`).join('')
  // A link to a question (/#faq-free) arrives before the questions exist, so the browser's own jump found nothing.
  if (hashMissed) document.getElementById(hashId)?.scrollIntoView()

  // ── Sign-up: keep what they typed so the studio can pick it up later ──
  function saveDraft() {
    const text = promptEl.value.trim()
    try {
      if (text) sessionStorage.setItem(LANDING_DRAFT_KEY, JSON.stringify({ prompt: text, type: currentType(), from: picked?.id ?? null }))
    } catch {
      // Private mode or storage blocked: sign-up still works, the prompt just isn't carried.
    }
  }
  function goSignUp() {
    saveDraft()
    navigate('/auth/sign-up')
  }
  on(box, 'submit', (e) => { e.preventDefault(); if (!send.disabled) goSignUp() })
  on(need('#attach'), 'click', goSignUp)
  on(need('#startCreating'), 'click', (e) => { if (newTab(e)) { saveDraft(); return } e.preventDefault(); goSignUp() })

  // ── Pages and features that aren't live yet ─────────────────────
  // Explore isn't built either, but its entry points open the Create your account page, the way Start free does,
  // and carry no prompt (Fish, 2 Oct; it was the toast): See all in Explore, the popup's More like this and the
  // footer's Explore.
  const SOON_TO_SIGN_UP = ['Explore']
  on(host, 'click', (e) => {
    const target = e.target as Element
    const soon = target.closest<HTMLElement>('[data-soon]')
    if (soon && SOON_TO_SIGN_UP.includes(soon.dataset.soon ?? '')) {
      if (soon instanceof HTMLAnchorElement && newTab(e)) return // the footer link opens sign-up in a new tab
      e.preventDefault()
      soon.closest('dialog')?.close()
      navigate('/auth/sign-up') // no saveDraft(): the box's prompt stays behind
      return
    }
    if (soon) {
      e.preventDefault()
      soon.closest('dialog')?.close()
      toast(`${soon.dataset.soon} is coming soon.`)
      return
    }
    const fq = target.closest('[data-faq-open]')
    if (fq) { const d = $<HTMLDetailsElement>(fq.getAttribute('href') ?? ''); if (d) d.open = true }
  })

  // ── Footer clip: no audio, loads only near the footer, never under reduced motion ──
  // It waits for the visitor's first gesture too (armed), like the studio clips and the showcase.
  const footVid = $<HTMLVideoElement>('#footVid')
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  if (footVid && (reduce || saveData)) {
    footVid.classList.add('still') // the poster frame is the ground
  } else if (footVid) {
    footVid.muted = true
    let footNear = false
    const footStart = () => {
      if (!footNear || !armed || disposed) return
      if (!footVid.getAttribute('src') && footVid.dataset.src) footVid.setAttribute('src', footVid.dataset.src)
      Promise.resolve(footVid.play()).then(() => footVid.classList.add('on')).catch(() => {})
    }
    const foot = $('.foot')
    if (foot) {
      watch((entries) => entries.forEach((en) => {
        footNear = en.isIntersecting
        if (!footNear) { footVid.pause(); return }
        footStart()
      }), { rootMargin: '300px' }).observe(foot)
    }
    onArm(footStart)
  }

  // ── Reduced motion: flat row, posters only, nothing moves ───────
  // The row runs in the ring's own order (−5 … +6 round the front card), so the calm cards sit in the middle as
  // they do on the wall at rest, and it opens with the front card (Sneaker pivot) centred (R5). In raw WALL order
  // the four loudest clips filled the first screen and Lemon and salt fell off the edge.
  function flatRow() {
    if (!N) return
    const front = ((Math.round(s) % N) + N) % N
    cards.forEach((c, k) => {
      let d = (((k - front) % N) + N) % N
      if (d > N / 2) d -= N
      c.style.order = reduce ? String(d) : ''
    })
    // Tab order follows the DOM, not `order`, so the cards also move into the row's order.
    if (reduce) ring.append(...[...cards].sort((a, b) => Number(a.style.order) - Number(b.style.order)))
    if (reduce) stage.scrollLeft = cards[front].offsetLeft + cards[front].offsetWidth / 2 - stage.clientWidth / 2
  }
  function applyMotion() {
    reduce = reduceMQ.matches
    host.classList.toggle('flat', reduce)
    if (reduce) cards.forEach((c, i) => { cardOn[i] = undefined; c.style.transform = ''; c.style.visibility = ''; c.tabIndex = 0; c.setAttribute('aria-hidden', 'false') })
    else { cards.forEach((c) => { c.tabIndex = -1 }); tabStop = -1 } // the wall's one tab stop comes back (layout)
    geometry()
    layout()
    flatRow()
    players.forEach(({ player, show }) => { show(); player.sync() })
    wake()
  }
  on(reduceMQ, 'change', applyMotion)
  on(smallMQ, 'change', () => { geometry(); layout() })
  let resizeFrame = 0
  on(window, 'resize', () => {
    if (galleryCols() !== gCols) drawGallery()
    if (resizeFrame) return
    resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; geometry(); layout() })
  })

  // The wall's loop sleeps while it's off screen, so reading the rest of the page costs nothing per frame.
  // A picked card's clip rests while the wall is off screen too: layout(), which rests it round the back,
  // doesn't run then, so it looped on for the rest of the visit.
  watch(([en]) => {
    wallOn = !!en?.isIntersecting
    const pi = picked ? WALL.indexOf(picked) : -1
    if (pi >= 0) { if (!wallOn) stopClip(cards[pi]); else if (cardOn[pi] !== false) playClip(cards[pi]) }
    wake()
  }).observe(wall)

  applyMotion()
  refresh()
  wake()

  return () => {
    disposed = true
    ctrl.abort()
    armCtrl.abort()
    clearTimeout(stillTimer)
    cancelAnimationFrame(stillFrame)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(typer)
    cancelAnimationFrame(resizeFrame)
    cancelAnimationFrame(fsTick)
    cancelAnimationFrame(soundRaf)
    timers.forEach(clearTimeout)
    timers.clear()
    observers.forEach((o) => o.disconnect())
    // Every sound and clip stops: the shared player isn't in the page, so leaving it would keep it playing.
    stopSound()
    if (!sound.paused) sound.pause()
    sound.removeAttribute('src')
    fsPauseAll()
    players.forEach(({ player }) => player.stop())
    cards.forEach((c) => stopClip(c))
    if (hoverHost) stopClip(hoverHost)
    if (footVid && !footVid.paused) footVid.pause()
    if (recipeDlg.open) recipeDlg.close()
    cards.forEach((c) => c.remove())
  }
}
