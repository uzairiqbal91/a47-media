'use client'

import { useEffect, useRef, useState } from 'react'
import { claudeConnectorHref, mcpServerUrl } from '@/lib/mcp/connect'
import { SITE_URL } from '@/lib/seo/site'
import { STEPS } from './mcp-content'
import { ChatScene } from './McpScenes'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Loads and plays every `video[data-src]` on the page while it is on screen and visible, and pauses it
 * when it leaves. Nothing loads before it is near the screen. With reduced motion the posters stay.
 */
export function McpAutoplay() {
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const root = document.querySelector<HTMLElement>('.mcp-lp')
    if (!root) return
    // The chat scenes hide their parts until they play only once this script runs (mcp-landing.css).
    root.dataset.js = ''
    const videos = [...root.querySelectorAll<HTMLVideoElement>('video[data-src]')]
    const play = (v: HTMLVideoElement) => {
      // The film after "Play with sound" is the viewer's to pause and play.
      if (reducedMotion() || v.offsetParent === null || v.dataset.manual) return
      if (!v.src) v.src = v.dataset.src ?? ''
      v.play().catch(() => {})
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const v = e.target as HTMLVideoElement
          if (e.isIntersecting) play(v)
          else if (!v.paused) v.pause()
        }
      },
      { rootMargin: '200px 0px' },
    )
    videos.forEach((v) => observer.observe(v))
    return () => observer.disconnect()
  }, [])
  return null
}

/**
 * "How it works": the step text scrolls on the left while one Claude chat stays put on the right and
 * plays the step in view. Below 960px each step carries its own chat, which plays once it is seen.
 */
export function McpHowItWorks() {
  const [active, setActive] = useState(0)
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]))
  const stepRefs = useRef<(HTMLElement | null)[]>([])

  useEffect(() => {
    if (!('IntersectionObserver' in window)) {
      setSeen(new Set(STEPS.map((_, i) => i)))
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          const i = Number((e.target as HTMLElement).dataset.step)
          setActive(i)
          setSeen((prev) => (prev.has(i) ? prev : new Set(prev).add(i)))
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    stepRefs.current.forEach((el) => el && observer.observe(el))
    return () => observer.disconnect()
  }, [])

  return (
    <div className="how-grid">
      <ol className="how-steps">
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            className="how-step"
            data-step={i}
            data-active={i === active || undefined}
            ref={(el) => { stepRefs.current[i] = el }}
          >
            <p className="how-label"><span>{s.num}</span>{s.label}{s.soon && <em className="soon">Coming soon</em>}</p>
            <h3>{s.title}</h3>
            <p className="how-body">{s.body}</p>
            <div className="how-inline"><ChatScene id={s.id} on={seen.has(i)} /></div>
          </li>
        ))}
      </ol>
      <div className="how-stage">
        <div className="how-sticky">
          <div className="how-stack">
            {STEPS.map((s, i) => <ChatScene key={s.id} id={s.id} on={i === active} />)}
          </div>
          <div className="how-dots" aria-hidden="true">
            {STEPS.map((s, i) => <i key={s.id} data-on={i === active || undefined} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The 45-second launch film: plays muted in view; "Play with sound" starts it over, unmuted, with controls. */
export function McpFilm() {
  const ref = useRef<HTMLVideoElement>(null)
  const [sound, setSound] = useState(false)

  const withSound = () => {
    const v = ref.current
    if (!v) return
    if (!v.src) v.src = v.dataset.src ?? ''
    v.dataset.manual = '1'
    v.muted = false
    v.loop = false
    v.controls = true
    v.currentTime = 0
    v.play().catch(() => {})
    setSound(true)
  }

  return (
    <div className="film-frame">
      <video
        ref={ref}
        data-src="/mcp/launch-film.mp4"
        poster="/mcp/launch-film-poster.jpg"
        muted
        loop
        playsInline
        preload="none"
        aria-label="The A47 launch film: one Claude chat makes a whole campaign for Lumastride, then four more brands."
      />
      {!sound && (
        <button type="button" className="film-sound" onClick={withSound}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>
          Play with sound · 0:45
        </button>
      )}
    </div>
  )
}

type Host = 'claude' | 'chatgpt'

/** Connect in three steps, for Claude or ChatGPT, with this site's server URL to copy. */
export function McpConnect({ signUpHref }: { signUpHref: string }) {
  const [host, setHost] = useState<Host>('claude')
  const [serverUrl, setServerUrl] = useState(() => mcpServerUrl(SITE_URL))
  const [copied, setCopied] = useState(false)

  useEffect(() => { setServerUrl(mcpServerUrl(window.location.origin)) }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(serverUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  const tabs: { id: Host; label: string }[] = [{ id: 'claude', label: 'Claude' }, { id: 'chatgpt', label: 'ChatGPT' }]

  return (
    <div className="connect-card">
      <div className="connect-tabs" role="tablist" aria-label="Your AI app">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`connect-tab-${t.id}`}
            aria-selected={host === t.id}
            aria-controls="connect-panel"
            onClick={() => setHost(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ol className="connect-steps" id="connect-panel" role="tabpanel" aria-labelledby={`connect-tab-${host}`}>
        <li>
          <b>Create your free A47 account.</b>
          <span>It is free to start. You will land on the page that connects your AI.</span>
          <a className="btn sm" href={signUpHref}>Start free</a>
        </li>
        <li>
          {host === 'claude' ? (
            <>
              <b>Add A47 to Claude.</b>
              <span>In Claude, open Settings → Connectors → Add custom connector. Name it A47 and paste this link:</span>
            </>
          ) : (
            <>
              <b>Add A47 to ChatGPT.</b>
              <span>In ChatGPT, turn on developer mode, then open Settings → Connectors → Add custom connector and paste this link:</span>
            </>
          )}
          <span className="url-row">
            <code>{serverUrl}</code>
            <button type="button" className="copy" onClick={copy} aria-live="polite">{copied ? 'Copied' : 'Copy'}</button>
          </span>
          {host === 'claude' && (
            <a className="btn ghost sm" href={claudeConnectorHref(serverUrl)} target="_blank" rel="noreferrer">
              Open Claude with this filled in ↗
            </a>
          )}
        </li>
        <li>
          <b>Sign in and press Allow.</b>
          <span>Then just ask: “Set up my brand from my website, then make an ad for my best seller.”</span>
        </li>
      </ol>
    </div>
  )
}
