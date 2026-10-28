'use client'

import { useEffect, useRef, useState } from 'react'
import { track } from '@vercel/analytics'
import { PlainButton } from '@/components/ui/plain-button'
import { initMissionControlDemo } from './mission-control-demo-runtime'
import { MC_MEDIA } from './mission-control-demo-data'
import { A47MediaLogo } from './MissionControlDemoMarks'
import { MissionControlLeadDialog } from './MissionControlLeadDialog'
import { LEAD_PLACEMENTS, type LeadPlacement } from './mission-control-demo-lead'
import './mission-control-demo.css'

// The Mission Control client preview: a month with a sample company (Dhow Invoicing) in about three
// minutes, for prospects BD sends the link to. Ported from Fish's prototype v2.4 (look signed by Fish,
// Figma "A47 · Mission Control Preview v2"). The six stage cards and their demos are built by
// mission-control-demo-runtime.ts inside the stages container below. Every "Do this with my company"
// button opens the phone-number popup (MissionControlLeadDialog).
export function MissionControlDemo() {
  const rootRef = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [lead, setLead] = useState<{ open: boolean; placement: LeadPlacement }>({ open: false, placement: 'hero' })
  const opener = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!rootRef.current) return
    setRoot(rootRef.current)
    return initMissionControlDemo(rootRef.current)
  }, [])

  // Back from sign-up or log-in (?lead=hero|header|close): open the popup again, then drop the flag
  // from the address so a reload or a shared link doesn't reopen it.
  useEffect(() => {
    const url = new URL(window.location.href)
    const placement = url.searchParams.get('lead') as LeadPlacement | null
    if (!placement || !LEAD_PLACEMENTS.includes(placement)) return
    setLead({ open: true, placement })
    url.searchParams.delete('lead')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const openLead = (placement: LeadPlacement, e: React.MouseEvent<HTMLButtonElement>) => {
    opener.current = e.currentTarget
    setLead({ open: true, placement })
    track('mc_demo_cta_click', { placement })
  }

  // Back: one step back when the visitor came from our own site, otherwise the homepage
  // (a link BD shares opens with no history of ours to go back to).
  const goBack = (e: React.MouseEvent<HTMLAnchorElement>) => {
    try {
      if (document.referrer && new URL(document.referrer).origin === window.location.origin && window.history.length > 1) {
        e.preventDefault()
        window.history.back()
      }
    } catch {
      // A malformed referrer: follow the link to the homepage.
    }
  }

  return (
    // `theme-site` (D2) on a wrapper, so the demo's own variables on .mc-demo still win inside it.
    <div className="theme-site">
      <div className="mc-demo" ref={rootRef}>
        <a
          href="#top"
          className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:m-2 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          Skip to content
        </a>

        <header className="top">
          <div className="top-in">
            <span className="logo" role="img" aria-label="A47 Media">
              <A47MediaLogo />
            </span>
            <span className="spacer" />
            <PlainButton className="btn rust cta" type="button" onClick={(e) => openLead('header', e)}>
              Do this with my company
            </PlainButton>
          </div>
        </header>

        <section className="hero" id="top" aria-labelledby="mc-h1">
          <div>
            <a className="back" href="/" onClick={goBack}>
              <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
              Back
            </a>
            <h1 id="mc-h1">
              Content done for you <em>before you wake.</em>
            </h1>
            <p className="lede">
              A47 learns how you write, reads the news in your industry every morning, and drafts the posts your
              customers will care about. You approve each one, or let it publish for you.
            </p>
            <div className="ctas">
              <a className="btn" href="#s-samples">Watch how it works</a>
              <PlainButton className="btn ghost" type="button" onClick={(e) => openLead('hero', e)}>
                Do this with my company
              </PlainButton>
            </div>
          </div>
          <div className="collage" aria-hidden="true">
            <img className="sun" src={`${MC_MEDIA}/mc/sun.webp`} alt="" width={452} height={450} />
            <img className="slab" src={`${MC_MEDIA}/mc/slab.webp`} alt="" width={334} height={867} />
            <img className="bust" src={`${MC_MEDIA}/mc/bust.webp`} alt="" width={665} height={864} />
            <img className="dot" src={`${MC_MEDIA}/mc/dot.webp`} alt="" width={188} height={188} />
            <span className="crop tl" style={{ left: '18%', top: '10%' }} />
            <span className="crop br" style={{ right: '8%', bottom: '14%' }} />
            <div className="float f1">
              <span className="ic">
                <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 6h16M4 12h16M4 18h10" />
                </svg>
              </span>
              <div>
                <b>Morning brief</b>
                <small>5 picks for Dhow’s readers</small>
              </div>
            </div>
            <div className="float f2">
              <span className="ic ok">
                <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </span>
              <div>
                <b>Sources checked</b>
                <small>VATupdate · 27 Sep 2026</small>
              </div>
            </div>
            <div className="float f3">
              <span className="ic">
                <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="17" rx="3" />
                  <path d="M3 9h18M8 2v4M16 2v4" />
                </svg>
              </span>
              <div>
                <b>Approved</b>
                <small>Posts Thu 1 Oct, 9:00</small>
              </div>
            </div>
          </div>
        </section>

        <div className="story">
          <nav className="rail" aria-label="The six stages">
            <p>How a month goes</p>
            <div className="rail-list">
              <span className="fill" id="railFill" aria-hidden="true" />
              <ol id="rail" />
            </div>
          </nav>
          <main className="stages" id="stages" />
        </div>

        <section className="close" id="close" aria-labelledby="closeH">
          <div>
            <h2 id="closeH">
              Stay in their feed every day without the <em>heavy lifting</em>
            </h2>
          </div>
          <div className="fig" aria-hidden="true">
            <img src={`${MC_MEDIA}/mc/sun.webp`} alt="" style={{ width: '70%', left: '22%', top: '6%' }} width={452} height={450} loading="lazy" />
            <img src={`${MC_MEDIA}/mcp/runner.webp`} alt="" style={{ width: '92%', left: '2%', bottom: 0 }} width={840} height={1123} loading="lazy" />
          </div>
          <div className="after">
            <p>
              A47 does the watching and the drafting, so your time goes to the people you sell to. Want to see your own
              first week?
            </p>
            <PlainButton className="btn rust" type="button" onClick={(e) => openLead('close', e)}>
              Do this with my company
            </PlainButton>
            <a className="btn ghost" href="#top" id="mc-again">
              Back to top
            </a>
          </div>
        </section>
        <footer>
          <span>Dhow Invoicing is a sample company. The news is real, and nothing here was posted.</span>
          <span className="rights">© 2026 A47 Media. All rights reserved.</span>
        </footer>
        <p className="sr" id="mc-status" role="status" aria-live="polite" />
        <MissionControlLeadDialog
          open={lead.open}
          placement={lead.placement}
          container={root}
          returnFocusTo={opener}
          onOpenChange={(open) => setLead((l) => ({ ...l, open }))}
        />
      </div>
    </div>
  )
}
