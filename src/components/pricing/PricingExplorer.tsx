'use client'

import { useEffect, useRef, useState } from 'react'
import {
  H1,
  SUBLINE,
  SIDES,
  MISSION_CONTROL,
  STUDIO,
  PLANS,
  FREE_LINE,
  FREE_NOTE,
  PICKED_BY_DEFAULT,
  MODEL_GROUPS,
  ALSO_INCLUDED,
  RUNS_ON,
  USAGE,
  REEL,
  planButton,
  priceLabel,
  type Plan,
  type Side,
} from './pricing-content'

// Fish's S2 "Night studio" (pricing canvas, 16 Oct): the A47 reel behind the title, a Creator Suite /
// Business switch, five plan cards with one light panel for the picked plan. Both sides and all five
// panels are rendered on the server (inactive ones carry `hidden`), so every price is in the HTML.

const MAX = PLANS[PLANS.length - 1].weekly!

function Reel() {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.muted = true // React does not render the muted attribute; autoplay needs it
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    v.play().catch(() => {})
  }, [])
  return (
    <div className="reelwrap" aria-hidden="true">
      <video ref={ref} className="reel" src={REEL.src} poster={REEL.poster} muted loop playsInline preload="metadata" />
    </div>
  )
}

function Weekly({ plan }: { plan: Plan }) {
  if (!plan.weekly) {
    return (
      <div className="meters">
        <p className="free">{FREE_LINE}</p>
        <p className="free-note">{FREE_NOTE}</p>
      </div>
    )
  }
  const rows: [string, number, number][] = [
    ['Images', plan.weekly.images, MAX.images],
    ['Short videos', plan.weekly.short, MAX.short],
    ['Premium videos', plan.weekly.premium, MAX.premium],
  ]
  return (
    <>
      <div className="meters">
        {rows.map(([label, n, max], i) => (
          <div key={label} className="meter-wrap">
            {i > 0 && <span className="or">or</span>}
            <div className="meter">
              <div className="row1">
                <span className="lab">{label}</span>
                <span className="num">{n}</span>
              </div>
              <span className="trk" role="img" aria-label={`${n} ${label.toLowerCase()} a week`}>
                <span className="fil" style={{ width: `${Math.max(2, Math.round((n / max) * 100))}%` }} />
              </span>
            </div>
          </div>
        ))}
      </div>
      <p className="fn">{STUDIO.footnote}</p>
    </>
  )
}

function Includes() {
  return (
    <div className="models">
      {MODEL_GROUPS.map((g) => (
        <div className="mg" key={g.label}>
          <span className="ml">{g.label}</span>
          <ul>
            {g.models.map((m) => (
              <li key={m.name}>
                <span className={`lg${m.shape ? ` ${m.shape}` : ''}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- maker logo, sized by CSS */}
                  <img src={m.logo} alt={m.maker} loading="lazy" decoding="async" />
                </span>
                <span className="mn">{m.name}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <ul className="chips">
        {ALSO_INCLUDED.map((x) => <li key={x}>{x}</li>)}
      </ul>
    </div>
  )
}

function RunsOn() {
  const logos = (hidden: boolean) =>
    RUNS_ON.map((l) => (
      // eslint-disable-next-line @next/next/no-img-element -- maker logo in a scrolling strip
      <img key={`${l.alt}${hidden ? '-2' : ''}`} className={l.size} src={l.logo} alt={hidden ? '' : l.alt} loading="lazy" decoding="async" />
    ))
  return (
    <div className="runs">
      <p>Runs on</p>
      <div className="vp">
        <div className="lt">
          {logos(false)}
          <span aria-hidden="true" className="dup">{logos(true)}</span>
        </div>
      </div>
    </div>
  )
}

export function PricingExplorer() {
  const [side, setSide] = useState<Side>('studio')
  const [picked, setPicked] = useState(PICKED_BY_DEFAULT)

  // "#mission-control" (the brief's jump link, and the footer of other pages) opens the Business side.
  useEffect(() => {
    const sync = () => {
      if (window.location.hash === '#mission-control') setSide('mc')
      if (window.location.hash === '#studio') setSide('studio')
    }
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  return (
    <>
      <section className="pricing-top">
        <Reel />
        <div className="scrim" aria-hidden="true" />
        <div className="wrap top">
          <h1>{H1}</h1>
          <p className="lede">{SUBLINE}</p>
          <div className="seg" role="group" aria-label="Two ways to get your content made">
            {SIDES.map((s) => (
              <button key={s.key} type="button" aria-pressed={side === s.key} aria-controls={s.target} onClick={() => setSide(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div id="studio" hidden={side !== 'studio'}>
        <section className="sec">
          <div className="wrap">
            <h2>{STUDIO.h2}</h2>
            <p className="sub">{STUDIO.intro}</p>
            <div className="tabs" role="group" aria-label="A47 Studio plans">
              {PLANS.map((p, i) => (
                <button key={p.name} type="button" className="tab" aria-pressed={picked === i} aria-controls={`plan-${p.name.toLowerCase()}`} onClick={() => setPicked(i)}>
                  <span className="k21">{p.name}</span>
                  {p.highlight && <span className="best">{p.highlight}</span>}
                  <span className="price">
                    {priceLabel(p)}
                    {p.price > 0 && <small>a month</small>}
                  </span>
                  <span className="bf">{p.bestFor}</span>
                  <span className="more">See what you get</span>
                </button>
              ))}
            </div>
            {PLANS.map((p, i) => {
              const b = planButton(p)
              return (
                <section key={p.name} id={`plan-${p.name.toLowerCase()}`} className="drawer dd" aria-label={`${p.name} plan`} hidden={picked !== i}>
                  <div className="hd">
                    <div>
                      <h3 className="k21">
                        {p.name}, {priceLabel(p)}
                        {p.price > 0 ? ' a month' : ''}
                      </h3>
                      <p>{p.bestFor}</p>
                    </div>
                    <a className="pill" href={b.href}>{b.label}</a>
                  </div>
                  <div>
                    <h4>Each week, about</h4>
                    <Weekly plan={p} />
                  </div>
                  <div>
                    <h4>Every plan includes</h4>
                    <Includes />
                  </div>
                </section>
              )
            })}
            <RunsOn />
          </div>
        </section>
        <section className="sec">
          <div className="wrap">
            <h2>How usage works</h2>
            <div className="usage3">
              {USAGE.map((u) => (
                <article key={u.title}>
                  <h3>{u.title}</h3>
                  <p>{u.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div id="mission-control" hidden={side !== 'mc'}>
        <section className="sec">
          <div className="wrap">
            <h2>{MISSION_CONTROL.h2}</h2>
            <div className="mccard">
              <div className="side">
                <p className="who">{MISSION_CONTROL.who}</p>
                <p className="pl">{MISSION_CONTROL.priceLine}</p>
                <a className="pill" href={MISSION_CONTROL.cta.href}>{MISSION_CONTROL.cta.label}</a>
              </div>
              <div>
                <details open>
                  <summary>What you get<span className="tog" aria-hidden="true">+</span></summary>
                  <div className="dd">
                    <ul className="tick">{MISSION_CONTROL.get.map((x) => <li key={x}>{x}</li>)}</ul>
                  </div>
                </details>
                <details open>
                  <summary>How it starts<span className="tog" aria-hidden="true">+</span></summary>
                  <div className="dd">
                    <ol>{MISSION_CONTROL.start.map((x) => <li key={x}>{x}</li>)}</ol>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
