// Behaviour for the signed-out homepage, ported from Fish's landing prototype v42.
// The markup is rendered by <Landing />; this wires the interactive parts inside that root:
// the curved 3D wall, the typed headline word, recipes filling the prompt box, the video band,
// the use-case showcase, the gap-free gallery, the recipe dialog, the FAQ and the footer clip.
// Everything it attaches is removed by the returned cleanup.

import { EXAMPLES, EXAMPLE_MEDIA, FAQS, RAILS, type Example, type RailId } from './landing-data'

export const LANDING_DRAFT_KEY = 'a47.landing.draft'

interface LandingOptions {
  /** Client-side navigation (the app router). */
  navigate: (href: string) => void
}

type WallGeometry = { R: number; P: number; step: number; max: number; px: number }

const BY_ID: Record<string, Example> = Object.fromEntries(EXAMPLES.map((e) => [e.id, e]))
const hasMedia = (ex: Example) => ex.type === 'Voice' || !!EXAMPLE_MEDIA[ex.id]
const hasClip = (ex: Example) => ex.type !== 'Voice' && !!EXAMPLE_MEDIA[ex.id]?.clip
const WALL = ['rooftop', 'kitchen', 'necklace', 'cat', 'launch', 'knafeh', 'run', 'perfume', 'flatlay', 'car', 'podcast', 'sneakerbox']
  .map((id) => BY_ID[id])
  .filter((ex): ex is Example => !!ex && hasMedia(ex))
const modelLine = (ex: Example) => (ex.todo ? 'Model to confirm' : `Made on ${ex.model}`)

// Headline words, and the wall examples each one points at (it shows their tag; it doesn't move the wall).
const WORDS = ['reel', 'ad', 'product shot', 'voiceover', 'post', 'story']
const CUE: Record<string, string[]> = {
  reel: ['cat'],
  ad: ['kitchen', 'car'],
  'product shot': ['necklace', 'perfume', 'sneakerbox'],
  voiceover: ['launch', 'podcast'],
  post: ['rooftop', 'knafeh', 'flatlay'],
  story: ['run'],
}

// Video band (v40): real examples by type, in place of the collage steps. Stand-ins until the
// content team's footage lands: the media audit's keep list, one voice card and three milder ones.
const REEL: { id: string; size?: 'lg' | 'tall' }[] = [
  { id: 'kitchen', size: 'lg' }, { id: 'flatlay', size: 'tall' }, { id: 'rooftop' }, { id: 'launch' },
  { id: 'day' }, { id: 'sprinkler' }, { id: 'necklace' }, { id: 'car' },
]

// Gallery: height as a share of the column width: [natural, least, most].
const GALLERY_ORDER = ['knafeh', 'perfume', 'poster', 'kitchen', 'dune', 'necklace', 'podcast', 'cat', 'flatlay', 'run', 'sneakerbox', 'car', 'sprinkler', 'day', 'rooftop', 'launch']
const G_H: Record<Example['ratio'], [number, number, number]> = {
  '9:16': [16 / 9, 1.1, 16 / 9],
  '16:9': [9 / 16, 9 / 16, 0.8],
  '1:1': [1, 0.85, 1.25],
  Audio: [1, 0.8, 1.6],
}

function posterLayers(ex: Example, { clip = true } = {}): string {
  if (ex.type === 'Voice') {
    const i = EXAMPLES.indexOf(ex)
    const bars = Array.from({ length: 16 }, (_, k) => `<b style="height:${18 + Math.round(Math.abs(Math.sin(k * 1.7 + i)) * 70)}%"></b>`).join('')
    const m = EXAMPLE_MEDIA[ex.id]
    const audio = clip && m?.clip ? `<audio class="clip" src="${m.clip}" preload="none" aria-hidden="true"></audio>` : ''
    return `<span class="poster voice" aria-hidden="true"></span><span class="wave" aria-hidden="true">${bars}</span>${audio}`
  }
  const m = EXAMPLE_MEDIA[ex.id]
  if (!m) return '<span class="poster" aria-hidden="true"></span>'
  return `<img class="photo" src="${m.poster}" alt="" decoding="async" draggable="false">`
    + (clip && m.clip ? `<video class="clip" src="${m.clip}" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>` : '')
}

function cardInner(ex: Example): string {
  const icon = ex.type === 'Voice' ? '♪' : ex.type === 'Image' ? '◻' : '▶'
  return `
    ${posterLayers(ex)}
    <span class="shade" aria-hidden="true"></span>
    <span class="top"><span class="tag">${ex.tag}</span><span class="len">${icon} ${ex.len}</span></span>
    <span class="cap"><span class="cap-title">${ex.title}</span><span class="cap-use">Use this prompt ↓</span></span>
    ${hasClip(ex) ? '<span class="progress" aria-hidden="true"><i></i></span>' : ''}`
}

// Use cases: one real output per use case, shown in the scroll-driven showcase (Fish, v24;
// the default since v39). Wide outputs fill the card; the rest play uncropped in a frame.
// The voice case carries its audio, so it gets a sound button (Fish, v31).
const SHOWCASE: { rail: RailId; id: string; sound?: boolean }[] = [
  { rail: 'posts', id: 'dune' },
  { rail: 'ugc', id: 'kitchen' },
  { rail: 'product', id: 'perfume' },
  { rail: 'story', id: 'run' },
  { rail: 'voice', id: 'launch', sound: true },
]
interface Feature {
  title: string
  description: string
  ex: Example
  clip: string | null
  still: string | null
  fit: 'cover' | 'frame'
  ratio: string
  sound: boolean
}
const FEATURES: Feature[] = SHOWCASE.flatMap(({ rail, id, sound }) => {
  const r = RAILS.find((x) => x.id === rail), ex = BY_ID[id], m = EXAMPLE_MEDIA[id]
  if (!r || !ex) return []
  return [{
    title: r.label,
    description: r.text,
    ex,
    clip: m?.clip ?? null,
    still: m?.poster ?? null,
    fit: m && m.w / m.h > 1.2 ? 'cover' : 'frame',
    ratio: m ? `${m.w} / ${m.h}` : '9 / 16',
    sound: !!sound,
  }]
})
const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2h3.2v12H3.5zM9.3 2h3.2v12H9.3z" fill="currentColor"/></svg>'
const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.2 14 8 4 13.8z" fill="currentColor"/></svg>'
const ICON_MUTED = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.4 6.2h2.3L7.8 3.4v9.2L4.7 9.8H2.4z" fill="currentColor" stroke-linejoin="round"/><path d="M10.6 6.2l3.2 3.6M13.8 6.2l-3.2 3.6"/></svg>'
const ICON_SOUND = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.4 6.2h2.3L7.8 3.4v9.2L4.7 9.8H2.4z" fill="currentColor" stroke-linejoin="round"/><path d="M10.4 6c.8.8.8 3.2 0 4M12.6 4.2c1.6 1.7 1.6 5.9 0 7.6"/></svg>'

function featureLayer(f: Feature): string {
  const cap = `<span class="fs-cap">${f.ex.title} · ${modelLine(f.ex)}</span>`
  const img = f.still ? `<img src="${f.still}" alt="" decoding="async" draggable="false">` : ''
  const vid = f.clip && f.ex.type !== 'Voice' ? `<video class="fs-vid" data-src="${f.clip}" poster="${f.still ?? ''}" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>` : ''
  const voiceAudio = f.clip && f.ex.type === 'Voice' ? `<audio class="fs-vid" data-src="${f.clip}" muted loop preload="none" aria-hidden="true"></audio>` : ''
  if (f.fit === 'cover') return `<div class="fs-layer">${img}${vid}${cap}</div>`
  const inner = f.ex.type === 'Voice' ? posterLayers(f.ex) + voiceAudio : img + vid
  const amb = f.still ? `<img class="fs-amb" src="${f.still}" alt="" decoding="async" draggable="false">` : ''
  return `<div class="fs-layer is-frame">${amb}<div class="fs-frame" style="aspect-ratio:${f.ratio}">${inner}${cap}</div></div>`
}

function reelHTML(): string {
  return REEL.flatMap(({ id, size }) => {
    const ex = BY_ID[id]
    if (!ex || !hasMedia(ex)) return []
    return [`<button type="button" class="rt${size ? ` ${size}` : ''}${hasClip(ex) ? ' has-clip' : ''}" data-id="${ex.id}" aria-label="Open the recipe: ${ex.title} (${ex.type})">${posterLayers(ex)}<span class="tag">${ex.type}</span><span class="rt-shade" aria-hidden="true"></span><span class="rt-cap" aria-hidden="true"><b>${ex.title}</b><span>${modelLine(ex)}</span><i>Use this recipe</i></span></button>`]
  }).join('')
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
  return col.map((c) => `<div class="g-col">${c.list.map(({ ex, h }) =>
    `<button type="button" class="g-tile${hasClip(ex) ? ' has-clip' : ''}" data-id="${ex.id}" style="aspect-ratio:1 / ${h.toFixed(4)}" aria-label="Open the recipe: ${ex.title}">${posterLayers(ex)}<span class="g-shade" aria-hidden="true"></span><span class="g-cap"><b>${ex.title}</b><span>${modelLine(ex)} · ${ex.len}</span></span></button>`).join('')}</div>`).join('')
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
  const on = (el: EventTarget, type: string, fn: (e: Event) => void) => el.addEventListener(type, fn, { signal })
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn() }, ms); timers.add(t); return t }
  const observers: IntersectionObserver[] = []
  let disposed = false
  let frame = 0

  // ── Toast ───────────────────────────────────────────────────────
  const toastEl = need('#toast')
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  function toast(msg: string) {
    toastEl.textContent = msg
    toastEl.classList.add('show')
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = later(() => toastEl.classList.remove('show'), 2600)
  }

  // ── Clip playback: hover (fine pointer) or pick. Reduced motion never plays. ──
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)')
  const smallMQ = matchMedia('(max-width: 760px)')
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)')
  let reduce = reduceMQ.matches

  function playClip(el: Element | null, { audible = false } = {}) {
    const v = el?.querySelector<HTMLMediaElement>('video.clip, audio.clip')
    if (!el || !v || reduce) return
    // Voice stays quiet until the card is chosen. A passing hover should not start the read.
    if (v instanceof HTMLAudioElement && !audible) return
    if (v instanceof HTMLAudioElement) v.muted = false
    // Older engines return undefined from play(); wrap so both shapes settle the same way.
    Promise.resolve(v.play()).then(() => el.classList.add('playing')).catch(() => {})
  }
  function stopClip(el: Element | null) {
    const v = el?.querySelector<HTMLMediaElement>('video.clip, audio.clip')
    if (!el || !v) return
    v.pause()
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
  on(host, 'pointerover', (e) => { if (finePointer.matches) setHover((e.target as Element).closest('.card, .tile, .g-tile')) })
  on(host, 'pointerout', (e) => { if (!(e as PointerEvent).relatedTarget) setHover(null) })

  // ── Hero: the curved wall ───────────────────────────────────────
  const stage = need('#stage'), ring = need('#ring'), wall = need('#wall'), tip = need('#addedTip')
  const promptEl = need<HTMLTextAreaElement>('#prompt'), send = need<HTMLButtonElement>('#send'), box = need<HTMLFormElement>('#box')
  const source = need('#source'), sourceText = need('#sourceText')
  const typeBtns = $$<HTMLButtonElement>('.type')
  const N = WALL.length
  const DRIFT = 0.16 // cards per second

  let G: WallGeometry = { R: 560, P: 640, step: 1, max: 52, px: 166 }
  const HOLD_MS = 5000 // a click stops the wall for 5s, then it carries on at the same pace (Fish, v42)
  let s = 0
  let spring: { target: number; response: number; damping: number } | null = null
  let sv = 0, driftV = 0, wallOn = true, frameDt = 1 / 60, holdUntil = 0
  let dragging = false, justDragged = false, kbdFocus = false
  let picked: Example | null = null, pickedEdited = false
  let typer = 0, last = performance.now()
  let tipTimer: ReturnType<typeof setTimeout> | undefined

  ring.replaceChildren() // idempotent if the page is set up twice (React dev remounts)
  const cards = WALL.map((ex) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'card' + (hasClip(ex) ? ' has-clip' : '') + (ex.type === 'Voice' ? ' is-voice' : '')
    el.setAttribute('aria-label', `Use this prompt: ${ex.title} (${ex.type})`)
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
    const max = small ? 44 : wall.clientHeight < 300 ? 46 : 52
    const gap = small ? 12 : 18
    const grow = P / (P - R * (1 - Math.cos((max * Math.PI) / 180)))
    const ch = Math.max(140, Math.round(wall.clientHeight / grow))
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
        el.tabIndex = visible ? 0 : -1
        el.setAttribute('aria-hidden', visible ? 'false' : 'true')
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
  function useRecipe(ex: Example, { fromWall = false } = {}) {
    picked = ex
    clearCue()
    pickedEdited = false
    const wi = WALL.indexOf(ex)
    cards.forEach((c, k) => { c.classList.toggle('is-picked', k === wi); if (k !== wi) stopClip(c) })
    // A clicked wall card stops where it is; a pick from elsewhere on the page brings its card round.
    if (wi >= 0 && !reduce) { hold(); if (!fromWall) springTo(s + offset(wi), { response: 0.5 }) }
    if (wi >= 0) playClip(cards[wi], { audible: true })
    setType(ex.type, true)
    source.hidden = false
    sourceText.textContent = `From “${ex.title}”`
    typeInto(ex.prompt)
    box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash')
    if (fromWall) {
      showTip()
      if (smallMQ.matches) box.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
    } else {
      need('#ask').scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
      toast(`“${ex.title}” is in the box. Change anything, then create.`)
    }
  }
  function clearPick() {
    picked = null
    cards.forEach((c) => { c.classList.remove('is-picked'); stopClip(c) })
    source.hidden = true
  }
  function typeInto(text: string) {
    cancelAnimationFrame(typer)
    if (reduce) { promptEl.value = text; refresh(); return }
    let k = 0
    promptEl.value = ''
    const step = () => {
      k = Math.min(text.length, k + 3)
      promptEl.value = text.slice(0, k)
      refresh()
      typer = k < text.length ? requestAnimationFrame(step) : 0
    }
    typer = requestAnimationFrame(step)
  }
  function showTip() {
    if (reduce) return
    if (tipTimer) clearTimeout(tipTimer)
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
  function refresh() {
    promptEl.style.height = 'auto'
    promptEl.style.height = Math.min(promptEl.scrollHeight, 180) + 'px'
    send.disabled = !promptEl.value.trim()
  }
  on(promptEl, 'input', () => {
    cancelAnimationFrame(typer)
    if (picked && !pickedEdited) { pickedEdited = true; sourceText.textContent = `Edited from “${picked.title}”` }
    if (!promptEl.value.trim() && picked) clearPick()
    refresh()
  })
  on(promptEl, 'keydown', (e) => {
    const k = e as KeyboardEvent
    if (k.key === 'Enter' && !k.shiftKey && !k.isComposing) { k.preventDefault(); if (!send.disabled) box.requestSubmit() }
  })
  on(need('#clearSource'), 'click', () => { cancelAnimationFrame(typer); clearPick(); promptEl.value = ''; refresh(); promptEl.focus() })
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
  on(wall, 'focusin', (e) => { kbdFocus = byKeyboard(e.target as Element) })
  on(wall, 'focusout', () => { kbdFocus = false })
  on(wall, 'keydown', (e) => {
    const k = e as KeyboardEvent
    if (reduce) return
    if (k.key === 'ArrowRight') { k.preventDefault(); springTo(nextCard(1)); hold() }
    if (k.key === 'ArrowLeft') { k.preventDefault(); springTo(nextCard(-1)); hold() }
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
  // Each word shows the tag on the nearest matching example, when it's in view. It no longer turns the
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

  // ── Video band: what you can make, with real examples (v40) ─────
  // Clips play muted only while their tile has been at least half on screen for 180ms (so flicking
  // past doesn't start downloads), never on load; four at most, two on phones, the most visible
  // first. One button pauses the band. Tiles open their recipe through the shared click handler.
  const reelGrid = need('#reelGrid'), reelToggle = need<HTMLButtonElement>('#reelToggle')
  reelGrid.innerHTML = reelHTML()
  const reelClips = [...reelGrid.querySelectorAll<HTMLElement>('.rt.has-clip')]
  const reelSeen = new Map<Element, number>(), reelSince = new Map<Element, number>()
  let reelPaused = false
  const reelHold = (t: Element) => {
    const v = t.querySelector<HTMLVideoElement>('video.clip')
    if (v && !v.paused) v.pause()
    t.classList.remove('playing')
  }
  function reelSync() {
    if (disposed) return
    const now = performance.now()
    const playing = reduce || reelPaused ? [] : [...reelSeen]
      .filter(([t, r]) => r >= 0.5 && now - (reelSince.get(t) ?? now) >= 180)
      .sort((a, b) => b[1] - a[1])
      .slice(0, smallMQ.matches ? 2 : 4)
      .map(([t]) => t)
    reelClips.forEach((t) => (playing.includes(t) ? playClip(t) : reelHold(t)))
  }
  function reelSetPaused(paused: boolean) {
    reelPaused = paused
    reelToggle.innerHTML = paused ? ICON_PLAY : ICON_PAUSE
    reelToggle.setAttribute('aria-label', paused ? 'Play videos' : 'Pause videos')
    reelSync()
  }
  reelToggle.hidden = !reelClips.length || reduce
  reelSetPaused(false)
  on(reelToggle, 'click', () => reelSetPaused(!reelPaused))
  const reelIO = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const r = en.isIntersecting ? en.intersectionRatio : 0
      if (r >= 0.5 && !((reelSeen.get(en.target) ?? 0) >= 0.5)) reelSince.set(en.target, performance.now())
      if (r < 0.5) reelSince.delete(en.target)
      reelSeen.set(en.target, r)
    })
    reelSync()
    later(reelSync, 200)
  }, { threshold: [0, 0.5, 0.75, 1] })
  reelClips.forEach((t) => reelIO.observe(t))
  observers.push(reelIO)

  // ── Use cases: the scroll-driven showcase ───────────────────────
  // One card pinned for a screen of scroll per use case. Scroll is the only source of truth:
  // a pill (or an arrow key) scrolls to its segment. Clips load only near the section, play
  // only while it's on screen, and can be paused; sound needs the viewer's own tap.
  const fs = need('#casesShow'), fsMedia = need('#fsMedia'), fsList = need('#fsList'), fsCount = need('#fsCount')
  const fsToggle = need<HTMLButtonElement>('#fsToggle'), fsSound = need<HTMLButtonElement>('#fsSound')
  const FSN = FEATURES.length
  const two = (n: number) => String(n).padStart(2, '0')
  let fsIdx = -1, fsTick = 0, fsInView = false, fsPaused = false, fsAudible = false
  fs.style.setProperty('--fs-n', String(FSN))
  fsMedia.innerHTML = FEATURES.map(featureLayer).join('')
  fsList.innerHTML = FEATURES.map((f, i) => `<li class="fs-item">
    <button type="button" class="fs-pill" data-i="${i}">${f.title}</button>
    <div class="fs-body" inert><div class="fs-body-in"><p>${f.description}</p><button type="button" class="pill fs-cta" data-i="${i}">Use this recipe</button></div></div>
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
  const fsVid = (i: number) => fsLayers[i]?.querySelector<HTMLMediaElement>('video.fs-vid, audio.fs-vid') ?? null
  function fsLoad(i: number) {
    const v = fsVid(i)
    if (!v || v.getAttribute('src') || reduce || !v.dataset.src) return
    v.src = v.dataset.src
    v.preload = 'metadata'
  }
  function fsPlay() {
    const v = fsVid(fsIdx)
    if (!v || reduce || fsPaused || !fsInView) return
    fsLoad(fsIdx)
    // Muted unless this use case carries sound and the viewer asked for it.
    v.muted = !(fsAudible && FEATURES[fsIdx].sound)
    Promise.resolve(v.play()).catch(() => { v.muted = true; Promise.resolve(v.play()).catch(() => {}) })
  }
  function fsPauseAll() { fsLayers.forEach((_, i) => { const v = fsVid(i); if (v) { v.pause(); v.muted = true } }) }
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
    fsLayers.forEach((L, k) => L.classList.toggle('on', k === i))
    fsCount.textContent = `${two(i + 1)} / ${two(FSN)}`
    fsToggle.hidden = !fsVid(i) || reduce // nothing moving, nothing to pause
    fsSound.hidden = !FEATURES[i].sound || !fsVid(i) || reduce
    fsLoad(i)
    fsLoad(i + 1)
    const v = fsVid(i)
    if (v && v.readyState) v.currentTime = 0
    fsPlay()
    // Pause the outgoing clip once its fade has finished.
    if (prev >= 0 && prev !== i) later(() => { if (fsIdx !== prev) fsVid(prev)?.pause() }, 700)
  }
  const fsTrack = () => fs.offsetHeight - innerHeight
  function fsUpdate() {
    fsTick = 0
    const track = fsTrack()
    const p = track > 0 ? Math.min(1, Math.max(0, -fs.getBoundingClientRect().top / track)) : 0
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
  window.addEventListener('scroll', fsSchedule, { passive: true, signal })
  on(window, 'resize', fsSchedule)
  function fsGo(i: number) {
    const top = scrollY + fs.getBoundingClientRect().top + ((i ? i + 0.1 : 0) * fsTrack()) / FSN + 1 // land clear of the seam
    scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' })
  }
  on(fsList, 'click', (e) => {
    const target = e.target as Element
    const cta = target.closest<HTMLElement>('.fs-cta')
    if (cta) { useRecipe(FEATURES[Number(cta.dataset.i)].ex); return }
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
  const fsNear = new IntersectionObserver(([en]) => { if (en?.isIntersecting) { fsLoad(Math.max(0, fsIdx)); fsLoad(Math.max(0, fsIdx) + 1) } }, { rootMargin: '100% 0px' })
  const fsSeen = new IntersectionObserver(([en]) => { fsInView = !!en?.isIntersecting; if (fsInView) fsPlay(); else fsPauseAll() })
  fsNear.observe(fs)
  fsSeen.observe(fs)
  observers.push(fsNear, fsSeen)
  fsUpdate()

  // ── Gallery: one tight wall that grows as you scroll ────────────
  const masonry = need('#masonry')
  const moreWrap = need('.made-more')
  const GALLERY = GALLERY_ORDER.map((id) => BY_ID[id]).filter((ex): ex is Example => !!ex && hasMedia(ex))
  const galleryCols = () => { const w = masonry.clientWidth || innerWidth; return w < 560 ? 2 : Math.min(5, Math.max(3, Math.floor(w / 230))) }
  let gCols = 0, gShown = 0
  function addBand() {
    // Phones show one band, cut at 800px with a fade (Fish, 23 Sep), so later bands would load unseen.
    if (smallMQ.matches && gShown > 0) { moreWrap.classList.add('in'); return }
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
    moreWrap.classList.toggle('in', reduce || smallMQ.matches)
    addBand()
  }
  drawGallery()
  // The button sits just under the wall, so it doubles as the "you've reached the end" marker.
  const moreIO = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) addBand() }), { rootMargin: '240px' })
  moreIO.observe(moreWrap)
  observers.push(moreIO)

  // ── Recipe dialog ───────────────────────────────────────────────
  const recipeDlg = need<HTMLDialogElement>('#recipe'), recipeBody = need('#recipeBody')
  function recipeArt(ex: Example) {
    const m = EXAMPLE_MEDIA[ex.id]
    if (!m) return posterLayers(ex, { clip: false })
    if (m.clip) return `<video class="r-media" src="${m.clip}" poster="${m.poster}" controls muted loop playsinline${reduce ? '' : ' autoplay'}></video>`
    return `<img class="r-media" src="${m.poster}" alt="${ex.title}, made with ${ex.model}">`
  }
  function openRecipe(ex: Example) {
    recipeBody.innerHTML = `
      <div class="r-art${ex.type === 'Voice' ? ' is-voice' : ''}">${recipeArt(ex)}</div>
      <div class="r-body">
        <p class="r-kicker">${ex.tag}</p>
        <h2 id="recipeTitle">${ex.title}</h2>
        <div class="r-meta"><span>${ex.type}</span><span>${ex.ratio}</span>${ex.type === 'Image' ? '' : `<span>${ex.len}</span>`}</div>
        <div><div class="r-label">Prompt</div><p class="r-prompt"></p></div>
        <dl class="r-grid">
          <dt>Model</dt><dd>${ex.todo ? 'To confirm' : ex.model}</dd>
          <dt>Cost</dt><dd>Shown before you create</dd>
        </dl>
        <div class="r-actions">
          <button class="pill" type="button" data-use>Use this recipe</button>
          <button class="pill ghost" type="button" data-soon="Explore">More like this</button>
        </div>
      </div>`
    const p = recipeBody.querySelector('.r-prompt')
    if (p) p.textContent = ex.prompt
    recipeBody.querySelector('[data-use]')?.addEventListener('click', () => { recipeDlg.close(); useRecipe(ex) }, { signal })
    recipeDlg.showModal()
  }
  on(host, 'click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('.tile, .g-tile, .rt')
    const ex = t?.dataset.id ? BY_ID[t.dataset.id] : undefined
    if (ex) openRecipe(ex)
  })
  on(need('#closeRecipe'), 'click', () => recipeDlg.close())
  on(recipeDlg, 'close', () => recipeBody.querySelector('video')?.pause())
  on(recipeDlg, 'click', (e) => { if (e.target === recipeDlg) recipeDlg.close() })

  // ── FAQ ─────────────────────────────────────────────────────────
  need('#qs').innerHTML = FAQS.map((f) => `<details${f.id ? ` id="${f.id}"` : ''}><summary>${f.q}</summary><div class="a"><p>${f.a}</p></div></details>`).join('')

  // ── Sign-up: keep what they typed so the studio can pick it up later ──
  function goSignUp() {
    const text = promptEl.value.trim()
    try {
      if (text) sessionStorage.setItem(LANDING_DRAFT_KEY, JSON.stringify({ prompt: text, type: currentType(), from: picked?.id ?? null }))
    } catch {
      // Private mode or storage blocked: sign-up still works, the prompt just isn't carried.
    }
    navigate('/auth/sign-up')
  }
  on(box, 'submit', (e) => { e.preventDefault(); if (!send.disabled) goSignUp() })
  on(need('#attach'), 'click', goSignUp)
  on(need('#startCreating'), 'click', (e) => { e.preventDefault(); goSignUp() })

  // ── Pages and features that aren't live yet ─────────────────────
  on(host, 'click', (e) => {
    const target = e.target as Element
    const soon = target.closest<HTMLElement>('[data-soon]')
    if (soon) {
      e.preventDefault()
      soon.closest('dialog')?.close()
      toast(`${soon.dataset.soon} is coming soon.`)
      return
    }
    const fq = target.closest('[data-faq-open]')
    if (fq) { const d = $<HTMLDetailsElement>(fq.getAttribute('href') ?? ''); if (d) d.open = true }
  })
  // No waitlist or newsletter service exists yet, so these say so instead of pretending to save.
  const notYet = (formSel: string, inputSel: string, msg: string) => {
    const form = $<HTMLFormElement>(formSel), input = $<HTMLInputElement>(inputSel)
    if (!form || !input) return
    on(form, 'submit', (e) => {
      e.preventDefault()
      if (!input.checkValidity()) { input.reportValidity(); return }
      toast(msg)
    })
  }
  notYet('#wait', '#waitEmail', 'The Mission Control waitlist opens soon.')
  notYet('#news', '#newsEmail', 'Product updates by email are coming soon.')

  // ── Footer clip: no audio, loads only near the footer, never under reduced motion ──
  const footVid = $<HTMLVideoElement>('#footVid')
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  if (footVid && (reduce || saveData)) {
    footVid.classList.add('still') // the poster frame is the ground
  } else if (footVid) {
    footVid.muted = true
    const footIO = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) { footVid.pause(); return }
      if (!footVid.getAttribute('src') && footVid.dataset.src) footVid.setAttribute('src', footVid.dataset.src)
      Promise.resolve(footVid.play()).then(() => footVid.classList.add('on')).catch(() => {})
    }), { rootMargin: '300px' })
    const foot = $('.foot')
    if (foot) footIO.observe(foot)
    observers.push(footIO)
  }

  // ── Reduced motion: flat row, nothing moves ─────────────────────
  function applyMotion() {
    reduce = reduceMQ.matches
    host.classList.toggle('flat', reduce)
    if (reduce) cards.forEach((c, i) => { cardOn[i] = undefined; c.style.transform = ''; c.style.visibility = ''; c.tabIndex = 0; c.setAttribute('aria-hidden', 'false') })
    geometry()
    layout()
    reelToggle.hidden = !reelClips.length || reduce
    reelSync()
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
  const wallIO = new IntersectionObserver(([en]) => { wallOn = !!en?.isIntersecting; wake() })
  wallIO.observe(wall)
  observers.push(wallIO)

  applyMotion()
  refresh()
  wake()

  return () => {
    disposed = true
    ctrl.abort()
    cancelAnimationFrame(frame)
    cancelAnimationFrame(typer)
    cancelAnimationFrame(resizeFrame)
    timers.forEach(clearTimeout)
    timers.clear()
    observers.forEach((o) => o.disconnect())
    cancelAnimationFrame(fsTick)
    fsPauseAll()
    cards.forEach((c) => c.remove())
    if (recipeDlg.open) recipeDlg.close()
  }
}
