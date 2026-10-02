// Behaviour for the Mission Control client preview, ported from Fish's prototype v2.4.
// The static shell is rendered by <MissionControlDemo />; this builds the six stage cards inside it and
// runs their demos. Each demo is state-driven: render() draws it from the shared state, handlers change
// the state and call update(). A scripted cursor ("Rania") only clicks real controls, so a visitor can
// take over at any moment. Everything this attaches is removed by the returned cleanup.

import {
  CHANNELS,
  MC_MEDIA,
  NOTES,
  NOTICED,
  QUESTIONS,
  QUEUE,
  SAMPLES,
  STORIES,
  WATCH,
  type Question,
  type Slide,
  type Story,
} from './mission-control-demo-data'

export const MC_DEMO_THEME_KEY = 'mcp-theme'

type Mode = 'idle' | 'play' | 'paused' | 'you' | 'done'

interface Decision {
  v: 'yes' | 'no' | 'change'
  note?: string
  at: number
}

interface DemoState {
  added: number[]
  read: boolean
  lit: number
  tab: number
  qi: number
  answers: Partial<Record<Question['k'], number>>
  typing: boolean
  lensBuilt: number
  shown: number
  tick: number
  decisions: Record<string, Decision>
  open: string | null
  storyId: string | null
  revised: boolean
  rejects: number
  outcome: 'approved' | 'skipped' | null
  reasons: string[]
  asking: boolean
  slide: number
  cadence: 'morning' | 'hour'
  mode: 'approve' | 'auto'
  chans: Set<string>
  published: number
}

interface StageDef {
  id: string
  label: string
  /** Playback length in ms, for the progress bar. */
  dur: number
  layout?: 'flip' | 'wide'
  showMode?: boolean
  ctrl?: boolean
  h: string
  body: string
  art: string
  title: string
  reset(s: DemoState): void
  render(d: Demo): string
  wire(d: Demo): void
  script(d: Demo): Promise<void>
  /** Renders into the demo header instead of the play button (the Draft's status bar). */
  head?(d: Demo): string
  titleFor?(): string
}

const CANCEL = Symbol('cancel')

const esc = (t: unknown) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const img = (path: string) => `${MC_MEDIA}/${path}`

const IC = {
  check: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  x: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  pen: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  left: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  right: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  replay: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  play: '<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>',
  pause: '<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15"/><rect x="14" y="4.5" width="4" height="15"/></svg>',
  hand: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5v-2a1.5 1.5 0 0 1 3 0V12M14 10.5a1.5 1.5 0 0 1 3 0V12M17 11.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-2.7L4.3 15a1.5 1.5 0 0 1 2.4-1.8L8 15"/></svg>',
}
const CURSOR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2.5 19.5 12l-7 1.6L9 20.5z" fill="#242424" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>'

// Instagram's own outline icons, for the post preview.
const NI = (p: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`
const NIC = {
  heart: NI('<path d="M12 20.5s-7.5-4.6-9.3-9.5C1.4 7.6 3.4 4.5 6.7 4.5c2 0 3.6 1 5.3 3 1.7-2 3.3-3 5.3-3 3.3 0 5.3 3.1 4 6.5-1.8 4.9-9.3 9.5-9.3 9.5z"/>'),
  comment: NI('<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 20.5l1.4-5.4A8.5 8.5 0 1 1 21 11.5z"/>'),
  share: NI('<path d="M22 3 2 10.5l7.5 3 3 7.5z"/><path d="M22 3 9.5 13.5"/>'),
  save: NI('<path d="M6 3.5h12v17l-6-4.6-6 4.6z"/>'),
}
// LinkedIn's action row (Phosphor icons, as in the Figma frame).
const LI = (p: string) => `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.38" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`
const LIC: Record<'like' | 'comment' | 'share' | 'send', string> = {
  like: LI('<path d="M15.73 7.3h-3.37v7.31h3.37c.31 0 .56-.25.56-.56V7.87c0-.31-.25-.57-.56-.57z"/><path d="M12.36 7.3 9.55 1.69a2.25 2.25 0 0 0-2.25 2.24v1.69H2.96a1.12 1.12 0 0 0-1.12 1.26l.84 6.74c.07.56.55.99 1.12.99h8.56"/>'),
  comment: LI('<path d="M3.19 12.43a6.75 6.75 0 1 1 2.36 2.36l-2.33.67a.56.56 0 0 1-.7-.7l.67-2.33z"/><path d="M6.74 7.87h4.5M6.74 10.11h4.5"/>'),
  share: LI('<path d="m12.36 10.68 3.37-3.38-3.37-3.37"/><path d="M2.25 14.05a6.74 6.74 0 0 1 6.74-6.75h6.74"/>'),
  send: LI('<path d="M14.77 2.52 1.68 6.21a.56.56 0 0 0-.09 1.05l6.01 2.85c.12.06.21.15.27.27l2.85 6.01a.56.56 0 0 0 1.05-.09l3.69-13.09a.56.56 0 0 0-.69-.69z"/><path d="m7.79 10.19 3.18-3.18"/>'),
}

class Demo {
  readonly def: StageDef
  readonly stage: HTMLElement
  readonly el: HTMLElement
  readonly body: HTMLElement
  readonly hslot: HTMLElement | null
  readonly titleEl: HTMLElement
  readonly modeEl: HTMLElement
  readonly bar: HTMLElement
  readonly pp: HTMLButtonElement
  readonly cursor: HTMLDivElement
  state: Mode = 'idle'
  instant = false
  userPaused = false
  private elapsed = 0
  private tok: { cancel: boolean; paused: boolean } = { cancel: true, paused: false }
  private seen = new Set<string>()
  private timers: ReturnType<typeof setTimeout>[] = []

  constructor(
    stage: HTMLElement,
    def: StageDef,
    private readonly env: Env,
  ) {
    this.def = def
    this.stage = stage
    this.el = stage.querySelector<HTMLElement>('.demo')!
    this.body = stage.querySelector<HTMLElement>('.demo-b')!
    this.hslot = stage.querySelector<HTMLElement>('.hslot')
    this.titleEl = stage.querySelector<HTMLElement>('.demo-h b')!
    this.modeEl = stage.querySelector<HTMLElement>('.mode')!
    this.bar = stage.querySelector<HTMLElement>('.prog-bar i')!
    this.pp = stage.querySelector<HTMLButtonElement>('[data-pp]')!
    this.pp.onclick = () => {
      if (this.state === 'play') {
        this.userPaused = true
        this.pause()
        env.say(`${this.label}: paused.`)
      } else if (this.state === 'paused') {
        this.userPaused = false
        this.resume()
      } else {
        this.userPaused = false
        void this.play()
      }
    }
    this.cursor = document.createElement('div')
    this.cursor.className = 'cursor'
    this.cursor.innerHTML = CURSOR + '<span>Rania</span>'
    this.el.appendChild(this.cursor)
    // A real click or key press inside a playing demo hands it to the visitor.
    const takeOverIfPlaying = (e: Event) => {
      if (e.isTrusted && this.state === 'play') this.takeOver(false)
    }
    this.el.addEventListener('pointerdown', takeOverIfPlaying, true)
    this.el.addEventListener('keydown', takeOverIfPlaying, true)
  }

  get label() {
    return this.def.label
  }

  /** 'new' the first time a key is seen (it animates in), '' after. */
  fresh(k: string) {
    if (this.seen.has(k)) return ''
    this.seen.add(k)
    return 'new'
  }

  update() {
    const a = document.activeElement as HTMLElement | null
    const key = a && this.el.contains(a) ? a.dataset.k : undefined
    this.body.innerHTML = this.def.render(this)
    if (this.def.head && this.hslot) this.hslot.innerHTML = this.def.head(this)
    if (this.def.titleFor) this.titleEl.textContent = this.def.titleFor()
    this.def.wire(this)
    if (key) this.el.querySelector<HTMLElement>(`[data-k="${key}"]`)?.focus({ preventScroll: true })
  }

  later(fn: () => void, ms: number) {
    if (this.instant || this.env.reduced()) {
      fn()
      return
    }
    this.timers.push(setTimeout(fn, ms))
  }

  clear() {
    this.timers.forEach(clearTimeout)
    this.timers = []
  }

  setMode(m: Mode) {
    this.state = m
    const label = { idle: 'Ready', play: 'Playing', paused: 'Paused', you: 'Your turn', done: 'Done' }[m]
    this.modeEl.className = 'mode ' + m
    if (this.modeEl.lastChild) this.modeEl.lastChild.textContent = label
    this.cursor.classList.toggle('on', m === 'play')
    const [ic, al] =
      m === 'play' ? [IC.pause, 'Pause demo'] : m === 'paused' || m === 'idle' ? [IC.play, 'Play demo'] : [IC.replay, 'Replay demo']
    this.pp.innerHTML = ic
    this.pp.setAttribute('aria-label', al)
    if (m === 'done') this.setProg(1)
    if (m === 'you' || m === 'idle') this.setProg(0)
  }

  setProg(v: number) {
    this.bar.style.transform = `scaleX(${v})`
  }

  resetState() {
    this.clear()
    this.seen.clear()
    this.def.reset(this.env.S)
    this.update()
  }

  async play({ instant = false } = {}) {
    this.cancelRun()
    this.resetState()
    const tok = (this.tok = { cancel: false, paused: false })
    this.instant = instant || this.env.reduced()
    this.elapsed = 0
    this.setProg(0)
    this.setMode(this.instant ? 'you' : 'play')
    this.cursor.style.setProperty('--t', '0s')
    this.cursor.style.setProperty('--x', '70%')
    this.cursor.style.setProperty('--y', '105%')
    try {
      await this.def.script(this)
      if (!tok.cancel) this.setMode(this.instant ? 'you' : 'done')
    } catch (e) {
      if (e !== CANCEL) throw e
    } finally {
      this.instant = false
    }
  }

  cancelRun() {
    this.tok.cancel = true
  }

  pause() {
    if (this.state === 'play') {
      this.tok.paused = true
      this.setMode('paused')
    }
  }

  resume() {
    if (this.state === 'paused') {
      this.tok.paused = false
      this.setMode('play')
    }
  }

  takeOver(resetFirst: boolean) {
    this.cancelRun()
    if (resetFirst) this.resetState()
    this.setMode('you')
  }

  /** Waits while playing; pausing holds the clock, cancelling throws. */
  async sleep(ms: number) {
    const tok = this.tok
    if (this.instant) {
      if (tok.cancel) throw CANCEL
      return
    }
    let left = ms
    while (left > 0) {
      if (tok.cancel) throw CANCEL
      await new Promise((r) => setTimeout(r, 40))
      if (!tok.paused) {
        left -= 40
        this.elapsed += 40
        this.setProg(Math.min(0.97, this.elapsed / this.def.dur))
      }
    }
    if (tok.cancel) throw CANCEL
  }

  private async move(el: HTMLElement) {
    if (this.instant) return
    const a = this.el.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const x = b.left - a.left + Math.min(b.width * 0.55, b.width - 8)
    const y = b.top - a.top + b.height * 0.55
    const cur = this.cursor.getBoundingClientRect()
    const d = Math.hypot(cur.left - a.left - x, cur.top - a.top - y)
    this.cursor.style.setProperty('--t', Math.min(0.9, 0.28 + d / 1400) + 's')
    this.cursor.style.setProperty('--x', x + 'px')
    this.cursor.style.setProperty('--y', y + 'px')
    await this.sleep(Math.min(900, 280 + d / 1.4))
  }

  /** The scripted cursor moves to a control and clicks it, as a visitor would. */
  async click(sel: string) {
    const el = this.el.querySelector<HTMLElement>(sel)
    if (!el) return
    await this.move(el)
    if (!this.instant) {
      this.cursor.classList.add('press')
      const r = document.createElement('span')
      r.className = 'ripple'
      r.style.left = this.cursor.style.getPropertyValue('--x')
      r.style.top = this.cursor.style.getPropertyValue('--y')
      this.el.appendChild(r)
      this.env.after(() => r.remove(), 520)
      await this.sleep(120)
      this.cursor.classList.remove('press')
    }
    this.el.querySelector<HTMLElement>(sel)?.click()
    await this.sleep(160)
  }
}

interface Env {
  S: DemoState
  say(text: string): void
  /** setTimeout that the cleanup cancels. */
  after(fn: () => void, ms: number): void
  reduced(): boolean
}

function initialState(): DemoState {
  return {
    added: [], read: false, lit: 0, tab: 0,
    qi: 0, answers: {}, typing: false,
    lensBuilt: 0,
    shown: 0, tick: 0, decisions: {}, open: null,
    storyId: null, revised: false, rejects: 0, outcome: null, reasons: ['Too salesy at the end'], asking: false, slide: 0,
    cadence: 'morning', mode: 'approve', chans: new Set(['li', 'ig']), published: 0,
  }
}

function buildStages(env: Env): StageDef[] {
  const S = env.S
  const $ = (sel: string, r: ParentNode) => r.querySelector<HTMLElement>(sel)
  const $$ = (sel: string, r: ParentNode) => Array.from(r.querySelectorAll<HTMLElement>(sel))
  const story = (id: string | null) => STORIES.find((x) => x.id === id)
  const answer = (k: Question['k']) => {
    const q = QUESTIONS.find((x) => x.k === k)!
    return q.o[S.answers[k] ?? q.pick]
  }
  // The draft uses the first story the visitor approved in the brief, or the suggested pick.
  const draftStory = (): Story => {
    const firstYes = STORIES.filter((s) => S.decisions[s.id] && S.decisions[s.id].v !== 'no').sort(
      (a, b) => S.decisions[a.id].at - S.decisions[b.id].at,
    )[0]
    return firstYes ?? STORIES.find((s) => s.suggested) ?? STORIES[0]
  }
  const toast = (d: Demo, text: string) => {
    let box = $('.toasts', d.el)
    if (!box) {
      box = document.createElement('div')
      box.className = 'toasts'
      box.setAttribute('aria-hidden', 'true')
      d.el.appendChild(box)
    }
    const t = document.createElement('div')
    t.className = 'toast'
    t.innerHTML = `<b>Learned:</b> ${esc(text)}`
    box.appendChild(t)
    env.after(() => t.remove(), 2700)
    env.say('Learned: ' + text)
  }

  const stages: StageDef[] = []

  // 1 · Samples
  stages.push({
    id: 'samples', label: 'Samples', dur: 9800,
    h: 'Start with what you’ve <em>written</em>.',
    body: 'Share a few posts, a blog, a newsletter. Your editor-in-chief reads them for how you actually sound, not how a template would.',
    art: `<span class="disc" style="height:62%;left:26%;bottom:18%;background:#D9582B"></span><img src="${img('mcp/figure.webp')}" alt="" width="720" height="1163" loading="lazy" style="height:100%;left:2%">`,
    title: 'Your samples',
    reset(s) { s.added = []; s.read = false; s.lit = 0; s.tab = 0 },
    render(d) {
      const n = S.added.length
      if (!S.read) {
        return `<div class="zone ${n ? 'full' : ''}" aria-label="Your samples">
            ${n ? S.added.map((i) => `<div class="row-file ${d.fresh('r' + i)}"><span class="ft">${SAMPLES[i].ft}</span><span>${esc(SAMPLES[i].title)}</span><span class="ok">${IC.check}</span></div>`).join('') : '<p class="empty">Drop in 3 to 5 things you’ve written: posts, blogs, newsletters.</p>'}
          </div>
          <div class="files">${SAMPLES.map((f, i) => (S.added.includes(i) ? '' : `<button class="file ${d.fresh('f' + i)}" type="button" data-k="f${i}" data-add="${i}"><span class="ft">${f.ft} · ${f.date}</span><b>${esc(f.title)}</b><span class="add">Add</span></button>`)).join('')}</div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:auto"><button class="btn rust" type="button" data-k="read" id="readBtn" ${n < 3 ? 'disabled' : ''}>Read my samples</button><span class="qcount">${n} of 3 added</span></div>`
      }
      const f = SAMPLES[S.tab]
      return `<div class="reader">
          <div class="docwrap ${d.fresh('doc')}"><div class="tabs" role="tablist" aria-label="Your samples">${SAMPLES.map((x, i) => `<button class="tab" type="button" role="tab" data-k="tab${i}" data-tab="${i}" aria-selected="${S.tab === i}">${x.ft}</button>`).join('')}</div>
          <div class="doc" role="tabpanel">${S.lit === 0 ? '<span class="scan"></span>' : ''}<p class="dh">${esc(f.title)}</p>${f.body.map((p) => `<p>${p}</p>`).join('')}</div></div>
          <div class="noticed"><h3>What it noticed</h3><ul>${NOTICED.slice(0, S.lit).map((t, i) => `<li class="${d.fresh('n' + i)}">${IC.check}${t}</li>`).join('')}</ul></div>
        </div>`
    },
    wire(d) {
      $$('[data-add]', d.body).forEach((b) => (b.onclick = () => {
        S.added.push(Number(b.dataset.add))
        d.update()
        if (S.added.length === 3) env.say('Three samples added.')
      }))
      const TABFOR = [0, 0, 1, 1, 2]
      const r = $('#readBtn', d.body)
      if (r) r.onclick = () => {
        S.read = true; S.lit = 0; S.tab = 0
        d.update()
        const step = () => {
          if (S.lit >= NOTICED.length) { env.say('Read. Five things noticed about how Dhow writes.'); return }
          S.lit++
          S.tab = TABFOR[S.lit - 1]
          d.update()
          d.later(step, 900)
        }
        d.later(step, 900)
      }
      $$('[data-tab]', d.body).forEach((b) => (b.onclick = () => { S.tab = Number(b.dataset.tab); d.update() }))
      $$('.u', d.body).forEach((u) => {
        const t = Number(u.dataset.t)
        if (t < S.lit - 1) { u.style.transition = 'none'; u.classList.add('on') }
        else if (t === S.lit - 1) requestAnimationFrame(() => requestAnimationFrame(() => u.classList.add('on')))
      })
    },
    async script(d) {
      await d.sleep(700)
      for (let i = 0; i < 3; i++) { await d.click(`[data-add="${i}"]`); await d.sleep(260) }
      await d.click('#readBtn')
      await d.sleep(5400)
    },
  })

  // 2 · Interview
  stages.push({
    id: 'interview', label: 'Interview', dur: 14800, layout: 'flip',
    h: 'Then a <em>proper interview</em> to craft your voice.',
    body: 'Who you write for, what posts should do for the business, where the red lines are. Six questions, one tap each.',
    art: `<img src="${img('mcp/wave.webp')}" alt="" width="600" height="603" loading="lazy" style="height:72%;left:0;bottom:6%"><img src="${img('mc/bust.webp')}" alt="" width="665" height="864" loading="lazy" style="height:100%;left:34%">`,
    title: 'Interview',
    reset(s) { s.qi = 0; s.answers = {}; s.typing = false },
    render(d) {
      const msg = (key: string, html: string) => `<div class="msg ${d.fresh(key)}"><span class="eic" aria-hidden="true"></span><span>${html}</span></div>`
      const msgs = [msg('m0', 'Hi Rania. I’ve read your samples. A few questions, so I write like you, for the right people.')]
      for (let i = 0; i < Math.min(S.qi + 1, QUESTIONS.length); i++) {
        if (i === S.qi && S.typing) break
        const q = QUESTIONS[i]
        msgs.push(msg('q' + i, q.q))
        const a = S.answers[q.k]
        if (a !== undefined) msgs.push(`<div class="msg me ${d.fresh('a' + i)}">${esc(q.o[a])}</div>`)
      }
      if (S.typing) msgs.push(`<div class="msg ${d.fresh('t' + S.qi)}"><span class="eic" aria-hidden="true"></span><span class="typing" aria-label="Typing"><i></i><i></i><i></i></span></div>`)
      const done = S.qi >= QUESTIONS.length
      if (done && !S.typing) msgs.push(msg('end', 'That’s everything. I’m turning your samples and answers into your brand voice.'))
      const q = QUESTIONS[S.qi]
      const replies = !done && !S.typing
        ? `<span class="hint">${S.qi + 1} of ${QUESTIONS.length} · the highlighted answer is our guess from your samples</span>${q.o.map((o, i) => `<button class="chip" type="button" data-k="o${S.qi}-${i}" data-o="${i}" aria-pressed="${i === q.pick}">${esc(o)}</button>`).join('')}`
        : `<span class="hint">${done ? 'Interview done' : 'Your editor-in-chief is typing…'}</span>`
      return `<div class="chat">${msgs.slice(-7).join('')}</div><div class="replies" role="group" aria-label="Your answer">${replies}</div>`
    },
    wire(d) {
      $$('[data-o]', d.body).forEach((b) => (b.onclick = () => {
        const q = QUESTIONS[S.qi]
        S.answers[q.k] = Number(b.dataset.o)
        S.qi++
        S.typing = S.qi <= QUESTIONS.length
        d.update()
        d.later(() => {
          S.typing = false
          d.update()
          if (S.qi >= QUESTIONS.length) env.say('Interview done.')
        }, 750)
      }))
    },
    async script(d) {
      await d.sleep(900)
      const plan = [0, 1, 0, 0, 0, 0]
      for (let i = 0; i < QUESTIONS.length; i++) { await d.sleep(500); await d.click(`[data-o="${plan[i]}"]`); await d.sleep(900) }
    },
  })

  // 3 · Brand voice
  const lens = (): [string, string[], boolean][] => [
    ['Tone', [answer('voice'), 'Opens with a number', 'Ends with one thing to do'], false],
    ['Audience', [answer('audience')], false],
    ['Goal', [answer('goal')], false],
    ['Covers', ['Getting paid on time', 'VAT and e-invoicing', 'Cash flow'], false],
    ['Red lines', answer('never') === 'Nothing is off limits' ? ['None set'] : answer('never').split(/, | and /).map((x) => x[0].toUpperCase() + x.slice(1)), true],
    ['Length', ['About 80 words on LinkedIn', '6 slides on Instagram'], false],
  ]
  stages.push({
    id: 'lens', label: 'Brand voice', dur: 5400,
    h: 'It all becomes your <em>brand voice</em>.',
    body: 'Your tone, audience, goal and red lines in one place. Every pick and every draft goes through it. You can edit it any time.',
    art: `<span class="disc" style="height:48%;left:44%;bottom:44%;background:#D9582B"></span><img src="${img('mcp/pillar.webp')}" alt="" width="600" height="623" loading="lazy" style="height:100%;left:4%">`,
    title: 'Brand voice',
    reset(s) { s.lensBuilt = 0 },
    render(d) {
      const L = lens()
      const built = S.lensBuilt
      const done = built >= L.length
      return `<dl class="lens" aria-label="Brand voice">
          <div class="lh"><b>Dhow Invoicing</b><span class="tag ${done ? 'ok' : ''}">${done ? 'Saved' : 'Building…'}</span></div>
          ${L.map(([k, v, strike], i) => `<div class="slot"><dt>${k}</dt><dd>${i < built ? v.map((x) => `<span class="tag ${d.fresh('l' + i + x)} ${strike ? 'strike' : ''}">${esc(x)}</span>`).join('') : '<span class="ph"></span>'}</dd></div>`).join('')}
        </dl>`
    },
    wire() {},
    async script(d) {
      const n = lens().length
      await d.sleep(800)
      for (let i = 1; i <= n; i++) { S.lensBuilt = i; d.update(); await d.sleep(520) }
      env.say('Brand voice saved.')
      await d.sleep(1400)
    },
  })

  // 4 · Morning brief
  stages.push({
    id: 'brief', label: 'Morning brief', dur: 13600, layout: 'wide',
    h: 'Wake up to a <em>complete brief</em> every morning.',
    body: 'Each morning it reads the news in your industry and brings you the few stories your customers will care about. In your first month, every story you approve, skip or note teaches it your taste.',
    art: `<img src="${img('mc/slab.webp')}" alt="" width="334" height="867" loading="lazy" style="height:96%;left:0"><img src="${img('mc/post-1.webp')}" alt="" width="238" height="378" loading="lazy" style="height:78%;left:16%;bottom:2%;transform:rotate(-6deg)"><img src="${img('mc/post-2.webp')}" alt="" width="238" height="378" loading="lazy" style="height:78%;left:38%;bottom:12%;transform:rotate(3deg)"><img src="${img('mc/post-3.webp')}" alt="" width="238" height="378" loading="lazy" style="height:78%;left:58%;bottom:0;transform:rotate(8deg)">`,
    title: 'Morning brief · Wed 30 Sep',
    reset(s) { s.shown = 0; s.decisions = {}; s.open = null; s.tick = 0 },
    render(d) {
      const decided = Object.keys(S.decisions).length
      const rows = STORIES.slice(0, S.shown).map((s, i) => {
        const dec = S.decisions[s.id]
        const cls = dec ? (dec.v === 'no' ? 'rejected' : 'accepted') : ''
        const st = dec ? (dec.v === 'no' ? 'Skipped' : 'Approved') : ''
        return `<div class="bi ${cls} ${d.fresh('b' + i)}" data-id="${s.id}">
            <img class="fav" src="${img(`mcf/${s.fav}.png`)}" alt="" width="30" height="30">
            <div><p class="hl">${esc(s.hl)}</p><p class="meta"><span>${esc(s.outlet)} · ${s.date}</span><span class="tag ok">${IC.check}Checked</span><span>${s.fits.map(esc).join(' · ')}</span></p></div>
            ${dec ? `<span class="state">${st}</span>` : `<div class="acts">
              <button class="act" type="button" data-k="y${s.id}" data-act="yes" aria-label="Approve: ${esc(s.hl)}">${IC.check}Approve</button>
              <button class="act" type="button" data-k="c${s.id}" data-act="change" aria-label="Add a note: ${esc(s.hl)}" aria-expanded="${S.open === s.id}">${IC.pen}Add a note</button>
              <button class="act" type="button" data-k="n${s.id}" data-act="no" aria-label="Skip: ${esc(s.hl)}">${IC.x}Skip</button></div>`}
            ${S.open === s.id && !dec ? `<div class="pop ${d.fresh('p' + s.id)}" role="group" aria-label="Add a note">${NOTES.map((n, j) => `<button class="chip" type="button" data-k="note${j}" data-note="${j}">${esc(n)}</button>`).join('')}</div>` : ''}
          </div>`
      }).join('')
      const pct = Math.round((decided / STORIES.length) * 100)
      return `<div class="watch">${S.shown < STORIES.length ? `<span>Watching</span><span class="src-tick">${WATCH[S.tick % WATCH.length]}</span>` : `<span>${STORIES.length} picks from this morning</span>`}
          <span class="meter"><span>Learning month · day 1</span><span class="bar" aria-hidden="true"><i style="--m:${pct}%"></i></span><span>${decided} of ${STORIES.length} decided</span></span></div>
        <div class="brief">${rows}</div>
        ${S.shown === 0 ? `<button class="btn rust" type="button" data-k="scan" id="scanBtn" style="align-self:flex-start">Open this morning’s brief</button>` : ''}`
    },
    wire(d) {
      const scan = $('#scanBtn', d.body)
      if (scan) scan.onclick = () => {
        S.tick = 0
        const tick = () => {
          if (S.shown >= STORIES.length) return
          S.tick++
          if (S.tick % 3 === 0) S.shown++
          d.update()
          if (S.shown < STORIES.length) d.later(tick, 170)
          else env.say('Five picks are in this morning’s brief.')
        }
        tick()
      }
      $$('[data-act]', d.body).forEach((b) => (b.onclick = () => {
        const id = b.closest<HTMLElement>('.bi')!.dataset.id!
        const v = b.dataset.act as Decision['v']
        const s = story(id)!
        if (v === 'change') { S.open = S.open === id ? null : id; d.update(); return }
        S.decisions[id] = { v, at: Date.now() + Math.random() }
        S.open = null
        d.update()
        toast(d, v === 'yes' ? s.learnYes : s.learnNo)
      }))
      $$('[data-note]', d.body).forEach((b) => (b.onclick = () => {
        const id = b.closest<HTMLElement>('.bi')!.dataset.id!
        const note = NOTES[Number(b.dataset.note)]
        S.decisions[id] = { v: 'change', note, at: Date.now() + Math.random() }
        S.open = null
        d.update()
        toast(d, note.toLowerCase())
      }))
    },
    async script(d) {
      await d.sleep(700); await d.click('#scanBtn'); await d.sleep(3200)
      await d.click('[data-id="einv"] [data-act="yes"]'); await d.sleep(700)
      await d.click('[data-id="bank"] [data-act="no"]'); await d.sleep(700)
      await d.click('[data-id="sbr"] [data-act="change"]'); await d.sleep(500)
      await d.click('[data-note="0"]'); await d.sleep(700)
      await d.click('[data-id="vat"] [data-act="yes"]'); await d.sleep(1200)
    },
  })

  // 5 · Draft
  const liHTML = (s: Story) => s.li.map((p, i) => {
    const delay = `style="animation-delay:${i * 180}ms"`
    if (p === '{END}') {
      if (S.revised) return S.outcome === 'approved' ? `<p>${esc(s.revised)}</p>` : `<p><mark>${esc(s.revised)}</mark></p>`
      return s.end ? `<p ${delay}>${esc(s.end)}</p>` : ''
    }
    if (p.startsWith('{LIST}')) {
      const [h, ...items] = p.slice(6).split('|')
      return `<div ${delay}><p>${esc(h)}</p><ol>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div>`
    }
    return `<p ${delay}>${esc(p)}</p>`
  }).join('') + `<p>${esc(s.cite)}</p>`
  const slideHTML = (sl: Slide, k: number, n: number, d: Demo | null) =>
    `<div class="slide ${k === 0 ? 'first' : ''} ${k % 2 ? 'alt' : ''} ${d ? d.fresh('sl' + k) : ''}" role="group" aria-roledescription="slide" aria-label="Slide ${k + 1} of ${n}"><img class="logo-d" src="${img('mcf/dhow-logo.png')}" alt="Dhow Invoicing" width="305" height="120"><span class="cnt">${k + 1} / ${n}</span>${sl.n ? `<span class="num">${sl.n}</span>` : ''}<h4>${esc(sl.h)}</h4><span class="rule"></span><p>${esc(sl.p)}</p>${sl.tip ? `<div class="tip"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4" stroke="#0B1636"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V17h5v-1.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" stroke="#D9AD4F"/><path d="M12 1v-.5M4.5 4.5 4 4M19.5 4.5 20 4M2 11h-.5M22 11h.5" stroke="#D9AD4F"/></svg><span><b>Tip:</b>${esc(sl.tip)}</span><svg class="go" viewBox="0 0 24 24" fill="none" stroke="#0B1636" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h18M15 6l6 6-6 6"/></svg></div>` : ''}</div>`
  const current = () => story(S.storyId) ?? draftStory()
  stages.push({
    id: 'draft', label: 'Draft', dur: 11400, layout: 'wide',
    h: 'You <em>pick</em> the story.<br>We <em>write</em> the posts.',
    body: 'One story becomes an Instagram carousel and a LinkedIn post, both in your brand voice. Approve them, or tell it what’s wrong: the fix becomes a rule for every post after.',
    art: `<span class="disc" style="height:30%;left:62%;bottom:58%;background:#8E1B1F"></span><img src="${img('mc/arm.webp')}" alt="" width="610" height="393" loading="lazy" style="height:82%;left:0">`,
    title: 'Draft',
    reset(s) { s.revised = false; s.rejects = 0; s.outcome = null; s.asking = false; s.slide = 0; s.reasons = ['Too salesy at the end']; s.storyId = draftStory().id },
    titleFor() { return `Draft · ${current().short}` },
    head(d) {
      if (S.outcome === 'approved') return `<div class="dbar ok ${d.fresh('ap')}">${IC.check}<span><b>Approved.</b> It posts Thu 1 Oct, 9:00.</span></div>`
      if (S.outcome === 'skipped') return `<div class="dbar"><span><b>Skipped.</b> Tomorrow’s brief brings a new story.</span></div>`
      if (S.asking) return ''
      return `<div class="dbar"><p><b>${S.revised ? 'Better?' : 'Your call.'}</b> ${S.revised ? 'The last line changed.' : 'Approve, or say what’s off.'}</p><button class="btn ghost" type="button" data-k="no" id="noBtn">Not this one</button><button class="btn rust" type="button" data-k="ok" id="okBtn">Approve</button></div>`
    },
    render(d) {
      const s = current()
      const n = s.slides.length
      const k = S.slide
      const sl = s.slides[k]
      const igMedia = sl.img
        ? `<img src="${sl.img}" alt="Instagram slide ${k + 1} of ${n}: ${esc(sl.h)} ${esc(sl.p)}" width="1080" height="1350">`
        : slideHTML(sl, k, n, d)
      const liMedia = s.liImg ? `<img src="${s.liImg}" alt="${esc(s.slides[0].h)}" width="1209" height="1160">` : slideHTML(s.slides[0], 0, n, null)
      const ask = S.asking
        ? `<div class="dbar col"><p style="font-weight:600" id="whyL">What’s not working?</p><div class="rowb" role="group" aria-labelledby="whyL">${['Too long', 'Wrong tone', 'Too salesy at the end'].map((r, i) => `<button class="chip" type="button" data-k="r${i}" data-r="${esc(r)}" aria-pressed="${S.reasons.includes(r)}">${r}</button>`).join('')}</div><div class="rowb"><button class="btn rust" type="button" data-k="send" id="sendBtn">Send to your editor-in-chief</button><button class="btn quiet" type="button" data-k="cancel" id="cancelBtn">Cancel</button></div></div>`
        : ''
      const rule = S.revised && !S.outcome ? `<div class="ruled ${d.fresh('rule')}">${IC.check}<span><b>Saved to your brand voice:</b> end with a question, not an instruction.</span></div>` : ''
      return `${ask}${rule}
        <div class="posts">
          <section class="pcard" aria-label="Instagram carousel"><span class="ptag t-ig">Instagram</span>
            <div class="ig">
              <div class="ig-top"><span class="av"><img src="${img('mcf/ig-avatar.jpg')}" alt="" width="28" height="28"></span><b>dhow_invoice</b><span class="more3" aria-hidden="true">···</span></div>
              <div class="ig-media">${igMedia}
                <button class="nav prev" type="button" data-k="prev" id="prevBtn" aria-label="Previous slide" ${k === 0 ? 'disabled' : ''}>${IC.left}</button>
                <button class="nav next" type="button" data-k="next" id="nextBtn" aria-label="Next slide" ${k === n - 1 ? 'disabled' : ''}>${IC.right}</button>
              </div>
              <div class="ig-acts" aria-hidden="true">${NIC.heart}${NIC.comment}${NIC.share}<span class="dots">${s.slides.map((_, i) => `<i class="${i === k ? 'on' : ''}"></i>`).join('')}</span>${NIC.save}</div>
              <div class="ig-txt"><p><b>dhow_invoice</b> ${esc(s.cap)}</p><p class="mut"><b>…</b> more</p></div>
            </div></section>
          <section class="pcard" aria-label="LinkedIn post"><span class="ptag in">LinkedIn</span>
            <div class="li">
              <div class="li-top"><img class="lav" src="${img('mcf/li-avatar.jpg')}" alt="" width="40" height="40"><div><b>Dhow Invoicing</b><small>20k Followers</small></div><span class="more3" aria-hidden="true">···</span></div>
              <div class="li-body ${d.fresh('li' + s.id + S.revised) ? 'typein' : ''}">${liHTML(s)}</div>
              <p class="li-tags">${esc(s.tags)}</p>
              <div class="li-media">${liMedia}</div>
              <div class="li-acts" aria-hidden="true">${(['like', 'comment', 'share', 'send'] as const).map((key) => `<span>${LIC[key]}${key[0].toUpperCase() + key.slice(1)}</span>`).join('')}</div>
            </div></section>
        </div>`
    },
    wire(d) {
      const on = (sel: string, fn: () => void) => {
        const b = $(sel, d.el)
        if (b) b.onclick = fn
      }
      on('#prevBtn', () => { S.slide = Math.max(0, S.slide - 1); d.update() })
      on('#nextBtn', () => { S.slide = Math.min(current().slides.length - 1, S.slide + 1); d.update() })
      on('#okBtn', () => { S.outcome = 'approved'; d.update(); env.say('Approved. It posts Thursday at 9:00.') })
      on('#noBtn', () => {
        if (S.rejects >= 1) { S.outcome = 'skipped'; d.update(); env.say('Skipped.'); return }
        S.asking = true
        d.update()
        const first = $('[data-r]', d.body)
        if (first && d.state === 'you' && !d.instant) first.focus({ preventScroll: true })
      })
      on('#cancelBtn', () => { S.asking = false; d.update() })
      on('#sendBtn', () => {
        S.asking = false; S.revised = true; S.rejects = 1
        d.update()
        env.say('Saved to your brand voice. The last line of the post changed.')
      })
      $$('[data-r]', d.el).forEach((b) => (b.onclick = () => {
        const r = b.dataset.r!
        S.reasons = S.reasons.includes(r) ? S.reasons.filter((x) => x !== r) : [...S.reasons, r]
        d.update()
      }))
    },
    async script(d) {
      await d.sleep(900)
      for (let i = 0; i < 2; i++) { await d.click('#nextBtn'); await d.sleep(650) }
      await d.click('#prevBtn'); await d.click('#prevBtn'); await d.sleep(400)
      await d.click('#noBtn'); await d.sleep(600)
      await d.click('#sendBtn'); await d.sleep(1600)
      await d.click('#okBtn'); await d.sleep(1400)
    },
  })

  // 6 · Autopilot
  stages.push({
    id: 'auto', label: 'Autopilot', dur: 10600, layout: 'flip',
    h: 'A month later, it runs on its own.',
    body: 'Every morning or every hour, it watches, picks and writes. Approve from your phone when you like, or let it publish to the channels you pick.',
    art: `<span class="disc" style="height:52%;left:48%;bottom:40%;background:#D9582B"></span><img src="${img('mcp/sequence.webp')}" alt="" width="1040" height="858" loading="lazy" style="height:100%;left:0">`,
    title: 'Autopilot · Fri 30 Oct',
    reset(s) { s.cadence = 'morning'; s.mode = 'approve'; s.chans = new Set(['li', 'ig']); s.published = 0 },
    render(d) {
      const others = STORIES.filter((s) => s.id !== S.storyId)
      const q = QUEUE.map((day, i) => {
        const s = (i === 0 ? story(S.storyId) : others[i - 1]) ?? STORIES[i]
        let st: string
        if (S.mode === 'auto') st = i < S.published ? '<span class="st ok">Published</span>' : i === S.published ? '<span class="st go">Publishing…</span>' : '<span class="st go">Scheduled</span>'
        else st = i === 0 ? '<span class="st ok">Approved</span>' : '<span class="st wait">Waiting for your yes</span>'
        return `<div class="qi"><span class="day">${day}</span><span class="t">${esc(s.hl)}</span>${st}${S.mode === 'auto' && i === S.published ? '<span class="prog"><i></i></span>' : ''}</div>`
      }).join('')
      const seg = (label: string, group: string, attr: string, items: [string, string][], now: string) =>
        `<div class="setrow"><span>${label}</span><div class="seg" role="group" aria-label="${group}">${items.map(([v, l]) => `<button type="button" data-k="${attr}${v}" data-${attr}="${v}" aria-pressed="${now === v}">${l}</button>`).join('')}</div></div>`
      return `<div class="later"><div class="cal" aria-hidden="true"><div class="mo">Oct</div><div class="d ${d.fresh('flip') ? 'flip' : ''}">30</div></div>
          <div><b>One month later.</b><div style="font-size:12px;color:var(--muted)">Your editor-in-chief has learned from a month of your picks.</div></div></div>
        ${seg('How often it checks', 'How often', 'cad', [['morning', 'Every morning'], ['hour', 'Every hour']], S.cadence)}
        ${seg('When a post is ready', 'When a post is ready', 'mode', [['approve', 'I approve each one'], ['auto', 'Publish for me']], S.mode)}
        <div class="setrow"><span style="font-style:italic;align-self:start;padding-top:4px">Where it posts</span><div class="chans" role="group" aria-label="Channels">${CHANNELS.map((c) => `<button class="ch" type="button" data-k="ch${c.id}" data-ch="${c.id}" aria-pressed="${S.chans.has(c.id)}"><span class="g" aria-hidden="true"><img class="${c.invertInDark ? 'inv' : ''}" src="${img(`mcf/${c.icon}.png`)}" alt="" width="26" height="26"></span>${c.label}</button>`).join('')}</div></div>
        <p class="qh">Your first week</p>
        <div class="queue ${d.fresh('queue')}" aria-label="Your first week">${q}</div>`
    },
    wire(d) {
      $$('[data-cad]', d.body).forEach((b) => (b.onclick = () => { S.cadence = b.dataset.cad as DemoState['cadence']; d.update() }))
      $$('[data-mode]', d.body).forEach((b) => (b.onclick = () => {
        S.mode = b.dataset.mode as DemoState['mode']
        S.published = 0
        d.clear()
        d.update()
        if (S.mode === 'auto') {
          const publish = () => {
            if (S.mode !== 'auto' || S.published >= QUEUE.length) return
            S.published++
            d.update()
            d.later(publish, 1700)
          }
          d.later(publish, 1700)
          env.say('It publishes for you now.')
        } else env.say('You approve each post.')
      }))
      $$('[data-ch]', d.body).forEach((b) => (b.onclick = () => {
        const k = b.dataset.ch!
        if (S.chans.has(k)) S.chans.delete(k)
        else S.chans.add(k)
        d.update()
      }))
    },
    async script(d) {
      await d.sleep(900)
      await d.click('[data-ch="web"]'); await d.click('[data-ch="x"]'); await d.sleep(400)
      await d.click('[data-mode="auto"]'); await d.sleep(5800)
    },
  })

  return stages
}

/**
 * Builds the six stage cards inside `root` (the `.mc-demo` element) and wires the rail, the stacking
 * cards, the theme switch and "Start again". Returns a cleanup that stops every demo and removes
 * everything it attached.
 */
export function initMissionControlDemo(root: HTMLElement): () => void {
  const rm = window.matchMedia('(prefers-reduced-motion: reduce)')
  const pending = new Set<ReturnType<typeof setTimeout>>()
  const after = (fn: () => void, ms: number) => {
    const t = setTimeout(() => { pending.delete(t); fn() }, ms)
    pending.add(t)
  }
  const status = root.querySelector<HTMLElement>('#mc-status')
  const env: Env = {
    S: initialState(),
    say(text) {
      if (!status) return
      status.textContent = ''
      after(() => { status.textContent = text }, 60)
    },
    after,
    reduced: () => rm.matches,
  }
  const STAGES = buildStages(env)

  const main = root.querySelector<HTMLElement>('#stages')!
  const rail = root.querySelector<HTMLElement>('#rail')!
  const railFill = root.querySelector<HTMLElement>('#railFill')
  main.innerHTML = ''
  rail.innerHTML = ''
  STAGES.forEach((st, i) => {
    rail.insertAdjacentHTML('beforeend', `<li><button type="button" data-go="${st.id}"><span class="n">${i + 1}</span>${st.label}</button></li>`)
    main.insertAdjacentHTML('beforeend', `<span class="anchor" id="s-${st.id}"></span><section class="stage" id="stage-${st.id}" data-s="${st.id}" aria-labelledby="h-${st.id}">
      <div class="card ${st.layout ?? ''}">
        <div class="copy">
          <div class="head"><h2 id="h-${st.id}">${st.h}</h2></div>
          <div class="more"><p class="body">${st.body}</p>
          ${st.ctrl ? `<div class="ctrl"><button class="btn ghost" type="button" data-try>${IC.hand}Try it yourself</button></div>` : ''}</div>
          <div class="art" aria-hidden="true">${st.art}</div>
        </div>
        <div class="demo" role="region" aria-label="${esc(st.title)}, interactive demo">
          <div class="demo-h ${st.head ? 'tall' : ''}"><b>${esc(st.title)}</b><span class="spacer" ${st.head ? 'hidden' : ''}></span><span class="mode" ${st.showMode ? '' : 'hidden'}><i></i><span>Ready</span></span>${st.head ? '<div class="hslot"></div>' : ''}<button class="ib" type="button" data-pp aria-label="Play demo" ${st.head ? 'hidden' : ''}>${IC.play}</button></div>
          <div class="prog-bar" aria-hidden="true"><i></i></div>
          <div class="demo-b"></div>
        </div>
      </div>
    </section>`)
  })

  const demos = STAGES.map((st) => new Demo(root.querySelector<HTMLElement>(`#stage-${st.id}`)!, st, env))
  demos.forEach((d) => {
    d.resetState()
    const tryBtn = d.stage.querySelector<HTMLElement>('[data-try]')
    if (tryBtn) tryBtn.onclick = () => {
      d.takeOver(true)
      d.body.querySelector<HTMLElement>('button:not([disabled])')?.focus()
      env.say(`${d.label}: your turn.`)
    }
  })
  rail.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => (b.onclick = () => {
    root.querySelector(`#s-${b.dataset.go}`)?.scrollIntoView({ behavior: rm.matches ? 'auto' : 'smooth', block: 'start' })
  }))

  // Which stage is on top drives the rail, the stacking and playback.
  let active = -1
  const stageEls = demos.map((d) => d.stage)
  const railButtons = Array.from(rail.querySelectorAll<HTMLButtonElement>('button'))
  const frame = () => {
    const vh = window.innerHeight
    let idx = -1
    stageEls.forEach((s, i) => {
      const r = s.getBoundingClientRect()
      if (r.top < vh * 0.5 && r.bottom > vh * 0.2) idx = i
    })
    // A card sinks as the next one slides over it.
    stageEls.forEach((s, i) => {
      const card = s.firstElementChild as HTMLElement
      const next = stageEls[i + 1]
      if (!next) { card.style.setProperty('--cover', '0'); return }
      const a = s.getBoundingClientRect()
      const b = next.getBoundingClientRect()
      const cover = Math.max(0, Math.min(1, (a.bottom - b.top) / Math.max(1, a.height)))
      card.style.setProperty('--cover', cover.toFixed(3))
    })
    // Once a later card has reached the pinned line, this one is fully covered: hide it, so a shorter or
    // scrolling card after it never lets it show through (the Draft card scrolls; the others pin).
    stageEls.forEach((s, i) => {
      const { top, height } = s.getBoundingClientRect()
      const covered = stageEls.slice(i + 1).some((n) => n.getBoundingClientRect().top <= top + 1) && height > 0
      s.style.visibility = covered ? 'hidden' : ''
    })
    if (idx === active) return
    active = idx
    railButtons.forEach((b, i) => {
      b.classList.toggle('now', i === idx)
      b.classList.toggle('done', idx > -1 && i < idx)
      if (i === idx) b.setAttribute('aria-current', 'step')
      else b.removeAttribute('aria-current')
    })
    railFill?.style.setProperty('--p', String(idx < 0 ? 0 : idx / (STAGES.length - 1)))
    const nowBtn = railButtons[idx]
    if (nowBtn?.parentElement && rail.scrollWidth > rail.clientWidth) {
      rail.scrollTo({ left: nowBtn.parentElement.offsetLeft - 16, behavior: rm.matches ? 'auto' : 'smooth' })
    }
    demos.forEach((d, i) => {
      if (i === idx) {
        if (d.state === 'idle') void d.play()
        else if (!d.userPaused) d.resume()
      } else d.pause()
    })
  }
  let raf = 0
  const onScroll = () => {
    if (raf) return
    raf = requestAnimationFrame(() => { raf = 0; frame() })
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll)

  // Reduced motion: every demo shows its finished state, and every control is live.
  if (rm.matches) demos.forEach((d) => void d.play({ instant: true }))
  frame()

  // Theme switch, remembered per viewer.
  try {
    const saved = localStorage.getItem(MC_DEMO_THEME_KEY)
    if (saved === 'light' || saved === 'dark') root.dataset.theme = saved
  } catch {}
  const themeBtn = root.querySelector<HTMLElement>('#mc-theme')
  if (themeBtn) themeBtn.onclick = () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
    root.dataset.theme = dark ? 'light' : 'dark'
    try { localStorage.setItem(MC_DEMO_THEME_KEY, root.dataset.theme) } catch {}
    env.say(dark ? 'Light mode' : 'Dark mode')
  }

  // Start again: every demo back to its first step, and back to the top.
  const again = root.querySelector<HTMLElement>('#mc-again')
  if (again) again.onclick = (e) => {
    e.preventDefault()
    demos.forEach((d) => { d.cancelRun(); d.resetState(); d.setMode('idle') })
    active = -1
    window.scrollTo({ top: 0, behavior: rm.matches ? 'auto' : 'smooth' })
  }

  return () => {
    window.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onScroll)
    if (raf) cancelAnimationFrame(raf)
    demos.forEach((d) => { d.cancelRun(); d.clear() })
    pending.forEach(clearTimeout)
    pending.clear()
    if (themeBtn) themeBtn.onclick = null
    if (again) again.onclick = null
    main.innerHTML = ''
    rail.innerHTML = ''
  }
}
