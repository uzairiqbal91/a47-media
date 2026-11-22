'use client'

import { useEffect, useRef, useState } from 'react'
import { StageMesh } from '@/components/shell/stage-mesh'
import { PlainButton } from '@/components/ui/plain-button'
import {
  H1,
  SUBLINE,
  SIDES,
  MISSION_CONTROL,
  STUDIO,
  PLANS,
  ALL_MODELS,
  FREE_WEEKLY,
  RUNS_ON,
  USAGE,
  REEL,
  planButton,
  priceLabel,
  yearlyLabel,
  type Plan,
  type Side,
} from './pricing-content'

// Fish's S2 "Night studio" (pricing canvas, 16 Oct): the A47 reel behind the title and an Individual /
// Business switch. Fish, 19 Oct: all four plans side by side (five until ENG-2258 dropped Creator), everything visible at once (Pika, OpenArt),
// in place of one card opening at a time. Both sides render on the server, so every price is in the HTML.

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

function PlanCard({ plan }: { plan: Plan }) {
  const b = planButton(plan)
  const w = plan.weekly
  return (
    <article id={`plan-${plan.name.toLowerCase()}`} className={plan.highlight ? 'plan hi' : 'plan'} aria-label={`${plan.name} plan`}>
      <div className="ph">
        <h3 className="k21">{plan.name}</h3>
        {plan.highlight && <span className="best">{plan.highlight}</span>}
      </div>
      <p className="price">
        {priceLabel(plan)}
        {plan.price > 0 && <small>a month</small>}
      </p>
      {yearlyLabel(plan) && <p className="bf">{yearlyLabel(plan)}</p>}
      <p className="bf">{plan.bestFor}</p>
      <a className={plan.highlight ? 'pill' : 'pill alt'} href={b.href} aria-label={plan.price > 0 ? `${b.label} with ${plan.name}` : undefined}>{b.label}</a>
      <ul className="feats">
        <li>{ALL_MODELS}</li>
        {w ? (
          <>
            <li><b>~{w.images}</b> images a week</li>
            <li><span className="or">or</span> <b>~{w.short}</b> short videos</li>
            <li><span className="or">or</span> <b>~{w.premium}</b> premium videos</li>
          </>
        ) : (
          <>
            <li><b>~{FREE_WEEKLY.images}</b> images a week</li>
            <li><span className="or">or</span> <b>{FREE_WEEKLY.short}</b> short video</li>
          </>
        )}
      </ul>
    </article>
  )
}

function RunsOn() {
  const logos = (hidden: boolean) =>
    RUNS_ON.map((l) => {
      const key = `${l.alt}${hidden ? '-2' : ''}`
      // eslint-disable-next-line @next/next/no-img-element -- maker logo in a scrolling strip
      const img = <img key={key} className={l.size} src={l.logo} alt={hidden || l.label ? '' : l.alt} loading="lazy" decoding="async" />
      // A mark with its model name beside it (Nano Banana): the text is the accessible name.
      // The duplicate strip is aria-hidden, but that wrapper is display:contents, which some
      // browsers drop from the accessibility tree. Hide the copy itself.
      return l.label ? <span key={key} className="lk" aria-hidden={hidden || undefined}>{img}<span>{l.label}</span></span> : img
    })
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
              <PlainButton key={s.key} type="button" aria-pressed={side === s.key} aria-controls={s.target} onClick={() => setSide(s.key)}>
                {s.label}
              </PlainButton>
            ))}
          </div>
        </div>
      </section>

      <div id="studio" hidden={side !== 'studio'}>
        <section className="sec">
          <div className="wrap">
            <h2>{STUDIO.h2}</h2>
            <div className="plans">
              {PLANS.map((p) => <PlanCard key={p.name} plan={p} />)}
            </div>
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
            {/* Fish, 19 Oct (sketch): a big centred Mission Control band in the Power Studio Product hero look,
                then What you get | How it works side by side, then the price line and two buttons. */}
            <div className="mcband">
              {/* Fish, 19 Oct: the Home stage's "Mesh drift" (StageMesh) behind the band. theme-a47 switches the
                  layer on; its base is this wrapper's #0B0B0B and its brightest point the slate in pricing.css. */}
              <div className="mcband-stage theme-a47" aria-hidden="true"><StageMesh /></div>
              <p className="mcband-kick">{MISSION_CONTROL.kick}</p>
              <p className="mcband-title">{MISSION_CONTROL.title}</p>
              <p className="mcband-who">{MISSION_CONTROL.who}</p>
            </div>
            <div className="mccard">
              <div className="mccols">
                <div>
                  <h3>What you get</h3>
                  <ul className="tick">{MISSION_CONTROL.get.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
                <div>
                  <h3>{MISSION_CONTROL.startHeading}</h3>
                  <ol>{MISSION_CONTROL.start.map((x) => <li key={x}>{x}</li>)}</ol>
                </div>
              </div>
              <div className="mcfoot">
                <p className="pl">{MISSION_CONTROL.priceLine}</p>
                <div className="mcbtns">
                  <a className="pill" href={MISSION_CONTROL.cta.href}>{MISSION_CONTROL.cta.label}</a>
                  <a className="pill alt" href={MISSION_CONTROL.demo.href}>{MISSION_CONTROL.demo.label}</a>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
