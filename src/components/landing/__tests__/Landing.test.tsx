/**
 * The signed-out homepage (Fish's landing redesign R5).
 *
 * The page is static markup plus a runtime that fills in the wall, the studio examples, the use-case
 * showcase, the gallery and the FAQ. These checks cover what a stranger relies on: the way into an
 * account, the prompt carried to sign-up, the demo link, credits that don't overclaim, sound that
 * only plays when asked, and forms that don't pretend to save an email.
 */
import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

import { Landing } from '../Landing'
import { LANDING_DRAFT_KEY } from '../landing-runtime'
import { EXAMPLES, FAQS, STUDIO, USE_CASES } from '../landing-data'

const title = (id: string) => EXAMPLES.find((e) => e.id === id)?.title
const WALL_IDS = ['sneakerpivot', 'palmride', 'terracedoor', 'sneakerreveal', 'launch', 'camptea', 'tealeaves', 'polostrike', 'goldgown', 'gallerywalk', 'podcast', 'lemonsalt']

// jsdom doesn't implement media playback; the spy also shows when the page asks for sound.
let play: MockInstance<HTMLMediaElement['play']>

beforeEach(() => {
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  push.mockClear()
  sessionStorage.clear()
  // jsdom has no layout, so it doesn't implement scrolling, and its <dialog> has no modal methods.
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Landing — signed-out homepage', () => {
  it('links to sign-in, sign-up and the Mission Control demo', () => {
    render(<Landing />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Create any reel\s*you can imagine/)
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login')
    expect(within(header).getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/auth/sign-up')
    expect(screen.getByRole('link', { name: /View Demo/ })).toHaveAttribute('href', '/mission-control/demo')
  })

  it('fills the wall in its calm-first order', () => {
    const { container } = render(<Landing />)
    const cards = [...container.querySelectorAll('#ring .card')]
    expect(cards).toHaveLength(12)
    expect(cards.map((c) => c.querySelector('.cap-title')?.textContent)).toEqual(WALL_IDS.map(title))
  })

  it('fills the studios, the use-case showcase and the FAQ', () => {
    const { container } = render(<Landing />)
    // Video: one tall clip beside two wide ones; Audio: the voices and the scenes, each with its own play button.
    expect(container.querySelectorAll('[data-slot="v1"] .st-pane')).toHaveLength(STUDIO.v1.items.length)
    expect(container.querySelector('[data-slot="v1"] .st-frame')).toHaveClass('is-stack')
    expect(within(container.querySelector<HTMLElement>('[data-slot="a1"]')!).getAllByRole('button', { name: /^Play / })).toHaveLength(STUDIO.a1.items.length)
    expect(within(container.querySelector<HTMLElement>('[data-slot="a2"]')!).getAllByRole('button', { name: /^Play / })).toHaveLength(STUDIO.a2.items.length)

    const pills = [...container.querySelectorAll('#fsList .fs-pill')]
    expect(pills.map((b) => b.textContent)).toEqual(USE_CASES.map((u) => u.title))
    expect(pills[0]).toHaveAttribute('aria-current', 'true')
    expect(container.querySelector('#fsCount')).toHaveTextContent('01 / 04')
    // Gold gown leads. Every use case offers the recipe, start-picture ones included (ENG-1244).
    expect(container.querySelector('.fs-layer.on .fs-cap')).toHaveTextContent('Gold gown · Made on Kling 3.0')
    expect(container.querySelector('.fs-item.on .fs-cta')).toHaveTextContent('Use this recipe')
    expect(container.querySelectorAll('#fsList .fs-cta')).toHaveLength(USE_CASES.length)
    expect(container.querySelector('#fsList .fs-need')).toBeNull()

    expect(container.querySelectorAll('#qs details')).toHaveLength(FAQS.length)
  })

  it('credits the model production lists and shows no build notes', () => {
    const { container } = render(<Landing />)
    const tile = (id: string) => container.querySelector(`.g-tile[data-id="${id}"] .g-cap span`)
    expect(tile('sneakerpivot')).toHaveTextContent('Made on Seedance 2.0 · 0:05')
    expect(tile('caferush')).toHaveTextContent(/^0:05$/) // production lists no model for Café rush

    const text = container.textContent ?? ''
    for (const banned of ['Origin to confirm', 'Model to confirm', 'TBC', 'Build note', 'PR #1270']) {
      expect(text).not.toContain(banned)
    }
    // No provenance claim: the team's clips aren't traced to A47 yet, and Café rush credits no model.
    expect(text).not.toMatch(/every example|examples? (on this page |here )?(was|were) made/i)
    expect(text).not.toMatch(/credited on each/i)
    expect(container.querySelector('.colophon')).toBeNull()
  })

  it('says how each studio demo was made', () => {
    const { container } = render(<Landing />)
    const credit = (slot: string) => container.querySelector(`[data-slot="${slot}"] .st-credit`)?.textContent
    // V1: each pane credited, production's models for the team's two clips, no camera-picker claim.
    expect(credit('v1')).toBe('Drone push-in: made on Kling 3.0 Omni. Push-in: Seedance 2.5. Drone rise: Seedance 2.0.')
    expect(credit('v1')).not.toMatch(/picker|written in the prompt/i)
    // V3: the +5s was made from the clip's last frame and joined outside A47, not by an Extend in A47.
    expect(credit('v3')).toBe('Made on Seedance 2.5 from the clip\'s last frame, then joined outside A47.')
    // I1: four runs, not four images from one prompt (ENG-1408: the line under the grid describes each picture).
    expect(credit('i1')).toBe('Made on Nano Banana Pro in four runs')
    expect(credit('i2')).toBe('Made on Nano Banana Pro')
    expect(credit('i3')).toBe('Made on Seedream 5.0 Pro')
  })

  it('acts out each Image card when it becomes active (ENG-1408)', () => {
    const { container } = render(<Landing />)
    const card = (slot: string) => container.querySelector<HTMLElement>(`[data-slot="${slot}"]`)!
    const make = card('i1'), place = card('i2'), retouch = card('i3')
    expect(make.querySelector('.vc-title')?.textContent).toBe('01Make')
    // Nothing is active at rest.
    expect(container.querySelectorAll('#studio-image .vc-card.is-active')).toHaveLength(0)
    expect(make.querySelector('.ih-line')?.textContent).toBe('Four takes on one summer still: a bag, a scarf and sunglasses on a bench.')
    // Make: four pictures as buttons; focusing one keeps it and the line describes it.
    const picks = [...make.querySelectorAll<HTMLButtonElement>('.ih-pick')]
    expect(picks).toHaveLength(4)
    fireEvent.focus(picks[2])
    fireEvent.focusIn(picks[2])
    expect(make).toHaveClass('is-active')
    expect(picks[2]).toHaveAttribute('aria-pressed', 'true')
    expect(make.querySelector('.ih-line')?.textContent).toBe('A canvas bag and rust scarf under olive trees at sunset.')
    // Leaving puts it back.
    fireEvent.keyDown(make, { key: 'Escape' })
    expect(make).not.toHaveClass('is-active')
    expect(make.querySelector('.ih-line')?.textContent).toMatch(/^Four takes/)
    // Place: the product and the new scene, with the prompt's own words.
    expect(place.querySelector('.ih-prod img')).toHaveAttribute('alt', 'Your product: Necklace macro')
    expect(place.querySelector('.ih-line')?.textContent).toMatch(/^“Keep the necklace exactly as in the reference/)
    // Keyboard users can reach Place too: the new scene is hidden at rest, so Tab has to show it.
    const placePane = place.querySelector<HTMLElement>('.ih-place')!
    expect(placePane).toHaveAttribute('tabindex', '0')
    expect(placePane).toHaveAccessibleName('Your product and the new scene')
    fireEvent.focusIn(placePane)
    expect(place).toHaveClass('is-active')
    fireEvent.keyDown(placePane, { key: 'Escape' })
    expect(place).not.toHaveClass('is-active')
    // Retouch: a slider; the arrow keys move the line.
    const slider = retouch.querySelector<HTMLElement>('[role="slider"]')!
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    fireEvent.keyDown(slider, { key: 'End' })
    expect(slider).toHaveAttribute('aria-valuenow', '100')
    expect(slider).toHaveAttribute('aria-valuetext', 'Changed picture only')
  })

  it('answers only what the product does', () => {
    const answer = (q: string) => FAQS.find((f) => f.q === q)?.a
    // The start-picture recipes give no one-click remake, but every card at the top fills the box.
    expect(answer('Do I need to know how to write prompts?')).toBe('No. Pick any example at the top of this page and its prompt drops into the box, ready to change and create.')
    // No video model offers 4:5.
    expect(answer('Will my videos fit Reels, TikTok and Shorts?')).toBe('Choose 9:16 before you create and your clip is ready for Reels, TikTok and Shorts. Use 16:9 for YouTube.')
    expect(FAQS.map((f) => f.a).join(' ')).not.toMatch(/4:5|unlimited|best models/i)
  })

  it('names the model in a recipe, and none where production lists none', () => {
    const { container } = render(<Landing />)
    fireEvent.click(container.querySelector('.g-tile[data-id="sneakerpivot"]')!)
    const dialog = container.querySelector<HTMLDialogElement>('#recipe')!
    expect(dialog).toHaveAttribute('open')
    expect(within(dialog).getByText('Model')).toBeInTheDocument()
    expect(within(dialog).getByText('Seedance 2.0')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Use this recipe' })).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(container.querySelector('.g-tile[data-id="caferush"]')!)
    expect(within(dialog).getByRole('heading', { name: 'Café rush' })).toBeInTheDocument()
    expect(within(dialog).queryByText('Model')).not.toBeInTheDocument()
  })

  it("puts a use case's recipe in the prompt box", () => {
    const { container } = render(<Landing />)
    fireEvent.click(container.querySelector('.fs-cta[data-i="1"]')!)
    expect(container.querySelector('#sourceText')).toHaveTextContent('From “Café rush”')
    expect(screen.getByRole('radio', { name: 'Video' })).toHaveAttribute('aria-checked', 'true')
  })

  it('says when a wall recipe needs a start picture', () => {
    const { container } = render(<Landing />)
    const card = [...container.querySelectorAll<HTMLElement>('#ring .card')].find((c) => c.textContent?.includes('Terrace door'))!
    fireEvent.click(card)
    expect(container.querySelector('#sourceText')).toHaveTextContent('From “Terrace door” · needs a start picture')
  })

  it('plays a voice only when Listen is pressed', () => {
    const { container } = render(<Landing />)
    const card = [...container.querySelectorAll<HTMLElement>('#ring .card')].find((c) => c.textContent?.includes('Drop-day voiceover'))!
    expect(card.querySelector('audio')).toBeNull()
    fireEvent.click(card)
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole('radio', { name: 'Audio' })).toHaveAttribute('aria-checked', 'true')

    const listen = screen.getByRole('button', { name: 'Listen to Drop-day voiceover' })
    fireEvent.click(listen)
    expect(play).toHaveBeenCalledTimes(1)
    expect((play.mock.contexts[0] as HTMLAudioElement).src).toContain('/landing/launch.mp3')
  })

  it('carries the typed prompt to sign-up', () => {
    const { container } = render(<Landing />)
    const prompt = screen.getByRole('textbox', { name: 'Describe what to make' })
    fireEvent.input(prompt, { target: { value: 'A cat in sunglasses on a lounger' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    fireEvent.submit(container.querySelector('#box')!)
    expect(push).toHaveBeenCalledWith('/auth/sign-up')
    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      prompt: 'A cat in sunglasses on a lounger',
      type: 'Image',
      from: null,
    })
  })

  it("carries a studio's first example to sign-up", () => {
    render(<Landing />)
    const video = screen.getByRole('region', { name: 'Direct every shot' })
    const start = within(video).getByRole('link', { name: 'Start free' })
    expect(start).toHaveAttribute('href', '/auth/sign-up')
    fireEvent.click(start)
    expect(push).toHaveBeenCalledWith('/auth/sign-up')
    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      prompt: STUDIO.v1.items[0].text,
      type: 'Video',
      from: null,
    })
  })

  it('has no Use cases column in the footer (Fish, 9 Oct: redundant)', () => {
    render(<Landing />)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).queryByRole('heading', { name: 'Use cases' })).not.toBeInTheDocument()
    expect(within(footer).queryByRole('link', { name: 'UGC videos' })).not.toBeInTheDocument()
  })

  it('has no footer link that leads nowhere', () => {
    render(<Landing />)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).queryByRole('link', { name: 'Cookie preferences' })).not.toBeInTheDocument()
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy-policy')
  })

  it('has no newsletter signup and links LinkedIn', () => {
    render(<Landing />)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(footer).queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
    expect(within(footer).getByRole('link', { name: 'A47 Media on LinkedIn (opens in a new tab)' })).toHaveAttribute('href', 'https://www.linkedin.com/company/a47media')
  })

  it('moves focus to a visible wall card before hiding the one that leaves', () => {
    const queued: FrameRequestCallback[] = []
    const realFrame = window.requestAnimationFrame
    const realCancel = window.cancelAnimationFrame
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queued.push(cb)
      return queued.length
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame
    const pump = (ms: number) => {
      let t = 0
      const end = ms
      let guard = 0
      while (t < end && guard < 80) {
        const batch = queued.splice(0, queued.length)
        if (batch.length === 0) break
        t += 32
        batch.forEach((cb) => cb(t))
        guard += 1
      }
    }
    try {
      const { container } = render(<Landing />)
      const cards = [...container.querySelectorAll<HTMLButtonElement>('#ring .card')]
      const rotateY = (el: HTMLElement) => {
        const match = el.style.transform.match(/rotateY\(([-\d.]+)deg\)/)
        return match ? Number(match[1]) : 0
      }
      const visible = cards.filter((card) => card.getAttribute('aria-hidden') !== 'true' && card.style.visibility !== 'hidden')
      expect(visible.length).toBeGreaterThan(1)
      const edge = visible.reduce((best, card) => Math.abs(rotateY(card)) > Math.abs(rotateY(best)) ? card : best)
      edge.focus()
      fireEvent.keyDown(container.querySelector('#wall')!, { key: rotateY(edge) < 0 ? 'ArrowLeft' : 'ArrowRight' })
      pump(900)
      expect(document.activeElement).not.toBe(edge)
      expect(edge.getAttribute('aria-hidden')).toBe('true')
      expect(document.activeElement?.getAttribute('aria-hidden')).not.toBe('true')
      expect((document.activeElement as HTMLElement).style.visibility).not.toBe('hidden')
    } finally {
      window.requestAnimationFrame = realFrame
      window.cancelAnimationFrame = realCancel
    }
  })

  it('sets itself up once under a strict-mode double mount', () => {
    const { container } = render(<StrictMode><Landing /></StrictMode>)
    expect(container.querySelectorAll('#ring .card')).toHaveLength(12)
    expect(container.querySelectorAll('#fsList .fs-item')).toHaveLength(USE_CASES.length)
    expect(container.querySelectorAll('[data-slot="a1"] .vo')).toHaveLength(STUDIO.a1.items.length)
    expect(container.querySelectorAll('[data-slot="a2"] [data-music-card]')).toHaveLength(STUDIO.a2.items.length)
    fireEvent.click(within(screen.getByRole('banner')).getByRole('link', { name: 'Start free' }))
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('removes what it added when the page unmounts', () => {
    const { container, unmount } = render(<Landing />)
    const ring = container.querySelector('#ring')!
    unmount()
    expect(ring.children).toHaveLength(0)
  })
})
