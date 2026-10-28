'use client'

import { useState } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import {
  MISSION_CONTROL_SERVICES,
  MISSION_CONTROL_SHOTS,
  STUDIO_SERVICES,
  STUDIO_SHOTS,
  MAIN_CTA,
  STUDIO_CTA,
  CARD_TITLES,
  FOUNDERS,
  TEAM_LEADS,
  TEAMMATES,
  type Teammate,
  type Service,
  type Shot,
} from './about-content'

// Fish's card-states prototype (15 Oct) for "What A47 Media does": two cards side by side; picking
// one lifts it and turns the other card's slot into a panel. The panels are rendered on the server
// too (hidden), so every word is in the HTML. The team grid sits at the bottom of this file.

function BackIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="M11 6l-6 6 6 6" />
    </svg>
  )
}

function cardClass(me: string, picked: string | null) {
  return 'card-wrap' + (picked === me ? ' is-active' : '') + (picked && picked !== me ? ' is-hidden' : '')
}

function Frame({ shots, active, step }: { shots: Shot[]; active: boolean; step: number }) {
  const steps = shots.length - 1
  return (
    <span className="frame">
      {shots.map((s, i) => {
        const on = active ? i === step + 1 : i === 0
        return (
          <span key={s.src} className={'layer' + (on ? ' on' : '')}>
            {/* eslint-disable-next-line @next/next/no-img-element -- stacked crossfade layers, sized by CSS */}
            <img className={s.screen ? 'shot' : undefined} src={s.src} alt={on ? s.alt : ''} loading="lazy" decoding="async" />
            <span className="tag">{s.tag}</span>
          </span>
        )
      })}
      {steps > 1 && (
        <span className="progress" aria-hidden="true">
          {Array.from({ length: steps }, (_, i) => (
            <span key={i} className={'bar' + (active && i <= step ? ' on' : '')} />
          ))}
        </span>
      )}
    </span>
  )
}

function ServicePanel({
  shown,
  eyebrow,
  title,
  services,
  step,
  onStep,
  onBack,
  cta,
}: {
  shown: boolean
  eyebrow: string
  title: string
  services: Service[]
  step: number
  onStep: (i: number) => void
  onBack: () => void
  cta: { label: string; href: string }
}) {
  return (
    <section className={'panel' + (shown ? ' is-shown' : '')} aria-label={title} aria-hidden={!shown} inert={!shown}>
      <div className="reveal phead">
        <span className="eyebrow">{eyebrow}</span>
        <p className="ptitle">{title}</p>
      </div>
      <ol className="steps">
        {services.map((s, i) => (
          <li key={s.title} className={'reveal step' + (shown && step === i ? ' is-current' : '')}>
            <h3 className="step-h">
              <PlainButton
                type="button"
                className="step-btn"
                aria-expanded={shown && step === i}
                onMouseEnter={() => onStep(i)}
                onFocus={() => onStep(i)}
                onClick={() => onStep(i)}
              >
                <span className="step-num">{String(i + 1).padStart(2, '0')}</span>
                <span className="step-text">{s.short}</span>
                <span className="sr-only">{s.title}</span>
              </PlainButton>
            </h3>
            <div className="step-body">
              <div>
                <p>{s.delivered}</p>
                <p className="b">{s.outcome}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="panel-foot reveal later">
        <PlainButton type="button" className="icon-btn" aria-label="Back" onClick={onBack}>
          <BackIcon />
        </PlainButton>
        <a className="pill" href={cta.href}>{cta.label}</a>
      </div>
    </section>
  )
}

export function WhatWeDoCards() {
  const [picked, setPicked] = useState<'mc' | 'studio' | null>(null)
  const [step, setStep] = useState(0)
  const pick = (k: 'mc' | 'studio') => {
    setPicked((p) => (p === k ? null : k))
    setStep(0)
  }
  const back = () => {
    setPicked(null)
    setStep(0)
  }
  return (
    <div className="pair">
      <div className="slot">
        <div className={cardClass('mc', picked)}>
          <PlainButton type="button" className="card-btn" data-scroll-reveal aria-label={`${CARD_TITLES.mc}: Mission Control, a done-for-you content team`} aria-pressed={picked === 'mc'} onClick={() => pick('mc')}>
            <Frame shots={MISSION_CONTROL_SHOTS} active={picked === 'mc'} step={step} />
            <span className="card-txt">
              <span className="card-title">{CARD_TITLES.mc}</span>
              <span className="card-sub">A done-for-you content team for B2B companies whose marketing is one person.</span>
            </span>
          </PlainButton>
        </div>
        <ServicePanel shown={picked === 'studio'} eyebrow="Do it myself" title="A47 Studio" services={STUDIO_SERVICES} step={step} onStep={setStep} onBack={back} cta={STUDIO_CTA} />
      </div>
      <div className="slot">
        <div className={cardClass('studio', picked)}>
          <PlainButton type="button" className="card-btn" data-scroll-reveal data-reveal-delay="1" aria-label={`${CARD_TITLES.studio}: A47 Studio, a self-serve studio`} aria-pressed={picked === 'studio'} onClick={() => pick('studio')}>
            <Frame shots={STUDIO_SHOTS} active={picked === 'studio'} step={step} />
            <span className="card-txt">
              <span className="card-title">{CARD_TITLES.studio}</span>
              <span className="card-sub">A self-serve studio for making AI video, images and voice.</span>
            </span>
          </PlainButton>
        </div>
        <ServicePanel shown={picked === 'mc'} eyebrow="Do it for me" title="Mission Control" services={MISSION_CONTROL_SERVICES} step={step} onStep={setStep} onBack={back} cta={MAIN_CTA} />
      </div>
    </div>
  )
}

// Team (Fish, Figma 16 Oct): heading and intro in a sidebar, then a portrait grid of the whole team,
// founders' row first. Every card is the same plain portrait that turns to colour on hover.
function MemberCard({ person }: { person: Teammate }) {
  return (
    <li className="member">
      <span className="frame">
        <span className="layer on">
          {/* eslint-disable-next-line @next/next/no-img-element -- portrait, sized by CSS */}
          <img src={person.photo} alt={person.name} loading="lazy" decoding="async" style={person.photoPosition ? { objectPosition: person.photoPosition } : undefined} />
        </span>
      </span>
      <span className="card-txt">
        <span className="card-title">{person.name}</span>
        <span className="card-sub">{person.role}</span>
      </span>
    </li>
  )
}

export function TeamSection({ intro }: { intro: string }) {
  return (
    <div className="team">
      <div className="team-copy" data-scroll-reveal>
        <h2>Meet the team behind A47 Media</h2>
        <p className="sub">{intro}</p>
      </div>
      <div className="team-grid">
        <ul className="team-row" aria-label="Founders and leadership" data-scroll-reveal>
          {[...FOUNDERS, ...TEAM_LEADS].map((t) => <MemberCard key={t.name} person={t} />)}
        </ul>
        <ul className="team-row" aria-label="Team" data-scroll-reveal data-reveal-delay="1">
          {TEAMMATES.map((t) => <MemberCard key={t.name} person={t} />)}
        </ul>
      </div>
    </div>
  )
}
