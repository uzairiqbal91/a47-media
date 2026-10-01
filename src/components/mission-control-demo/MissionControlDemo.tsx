'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { initMissionControlDemo } from './mission-control-demo-runtime'
import { MC_MEDIA } from './mission-control-demo-data'
import { A47MediaLogo } from './MissionControlDemoMarks'
import './mission-control-demo.css'

// The Mission Control client preview: a month with a sample company (Dhow Invoicing) in about three
// minutes, for prospects BD sends the link to. Ported from Fish's prototype v2.4 (look signed by Fish,
// Figma "A47 · Mission Control Preview v2"). The six stage cards and their demos are built by
// mission-control-demo-runtime.ts inside the stages container below.
export function MissionControlDemo() {
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!rootRef.current) return
    return initMissionControlDemo(rootRef.current)
  }, [])

  return (
    <div className="mc-demo" ref={rootRef}>
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:m-2 focus:rounded-md focus:bg-[#973126] focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>

      <header className="top">
        <div className="top-in">
          <span className="logo" role="img" aria-label="A47 Media">
            <A47MediaLogo />
          </span>
          <span className="spacer" />
          <button className="theme" id="mc-theme" type="button" aria-label="Switch light or dark mode">
            <svg className="i sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
            <svg className="i moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            </svg>
          </button>
          <a className="btn rust cta" href="#close">Do this with my company</a>
        </div>
      </header>

      <section className="hero" id="top" aria-labelledby="mc-h1">
        <div>
          <h1 id="mc-h1">
            Content done for you <em>before you wake.</em>
          </h1>
          <p className="lede">
            A47 learns how you write, reads the news in your industry every morning, and drafts the posts your
            customers will care about. You approve each one, or let it publish for you.
          </p>
          <div className="ctas">
            <a className="btn" href="#s-samples">Watch it work</a>
            <a className="btn ghost" href="#close">Do this with my company</a>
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
          <Link className="btn rust" href="/contact">
            Do this with my company
          </Link>
          <a className="btn ghost" href="#top" id="mc-again">
            Start again
          </a>
        </div>
      </section>
      <footer>
        <span>Dhow Invoicing is a sample company. The news is real, and nothing here was posted.</span>
        <span className="rights">© 2026 A47 Media. All rights reserved.</span>
      </footer>
      <p className="sr" id="mc-status" role="status" aria-live="polite" />
    </div>
  )
}
