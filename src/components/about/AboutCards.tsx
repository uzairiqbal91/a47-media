'use client'

import { useState } from 'react'
import {
  MISSION_CONTROL_SERVICES,
  MISSION_CONTROL_SHOTS,
  STUDIO_SERVICES,
  STUDIO_SHOTS,
  MAIN_CTA,
  STUDIO_CTA,
  FOUNDERS,
  type Founder,
  type Service,
  type Shot,
} from './about-content'

// Fish's card-states prototype (15 Oct), used twice on /about-us: "What A47 Media does" and the
// team. Two cards side by side; picking one lifts it and turns the other card's slot into a
// panel. The panels are rendered on the server too (hidden), so every word is in the HTML.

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
              <button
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
              </button>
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
        <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}>
          <BackIcon />
        </button>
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
          <button type="button" className="card-btn" aria-label="Mission Control: a done-for-you content team" aria-pressed={picked === 'mc'} onClick={() => pick('mc')}>
            <Frame shots={MISSION_CONTROL_SHOTS} active={picked === 'mc'} step={step} />
            <span className="card-txt">
              <span className="card-title">Mission Control</span>
              <span className="card-sub">A done-for-you content team for B2B companies whose marketing is one person.</span>
            </span>
          </button>
        </div>
        <ServicePanel shown={picked === 'studio'} eyebrow="Do it myself" title="A47 Studio" services={STUDIO_SERVICES} step={step} onStep={setStep} onBack={back} cta={STUDIO_CTA} />
      </div>
      <div className="slot">
        <div className={cardClass('studio', picked)}>
          <button type="button" className="card-btn" aria-label="A47 Studio: a self-serve studio" aria-pressed={picked === 'studio'} onClick={() => pick('studio')}>
            <Frame shots={STUDIO_SHOTS} active={picked === 'studio'} step={step} />
            <span className="card-txt">
              <span className="card-title">A47 Studio</span>
              <span className="card-sub">A self-serve studio for making AI video, images and voice.</span>
            </span>
          </button>
        </div>
        <ServicePanel shown={picked === 'mc'} eyebrow="Do it for me" title="Mission Control" services={MISSION_CONTROL_SERVICES} step={step} onStep={setStep} onBack={back} cta={MAIN_CTA} />
      </div>
    </div>
  )
}

function NotePanel({ founder, shown, onBack }: { founder: Founder; shown: boolean; onBack: () => void }) {
  return (
    <section className={'note' + (shown ? ' is-shown' : '')} aria-label={founder.name} aria-hidden={!shown} inert={!shown}>
      <div className="note-body">
        <p className="role">{founder.role}</p>
        <h3 className="hand">{founder.name}</h3>
        <ul>
          {founder.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
        <span className="sign" aria-hidden="true">{founder.first}</span>
      </div>
      <div className="panel-foot">
        <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}>
          <BackIcon />
        </button>
        <a className="pill" href={founder.linkedin} target="_blank" rel="noopener noreferrer">
          Connect with {founder.first} on LinkedIn
        </a>
      </div>
    </section>
  )
}

// Team (Fish, 15 Oct): the same card build at half size. The heading and intro sit on the left;
// picking a founder swaps the intro for their handwritten note.
export function TeamSection({ intro }: { intro: string }) {
  const [picked, setPicked] = useState<Founder['key'] | null>(null)
  return (
    <div className="team">
      <div className="team-copy">
        <h2>Meet the team behind A47 Media</h2>
        <div className="team-stage">
          <p className={'sub team-intro' + (picked ? ' is-away' : '')} aria-hidden={picked ? true : undefined}>{intro}</p>
          {FOUNDERS.map((f) => (
            <NotePanel key={f.key} founder={f} shown={picked === f.key} onBack={() => setPicked(null)} />
          ))}
        </div>
      </div>
      <div className="pair team-cards">
        {FOUNDERS.map((f) => (
          <div key={f.key} className={'card-wrap' + (picked === f.key ? ' is-active' : '') + (picked && picked !== f.key ? ' is-quiet' : '')}>
            <button
              type="button"
              className="card-btn"
              aria-label={`${f.name}, ${f.role}`}
              aria-pressed={picked === f.key}
              onClick={() => setPicked((p) => (p === f.key ? null : f.key))}
            >
              <span className="frame">
                <span className="layer on">
                  {/* eslint-disable-next-line @next/next/no-img-element -- portrait, sized by CSS */}
                  <img src={f.photo} alt={f.name} loading="lazy" decoding="async" />
                </span>
              </span>
              <span className="card-txt">
                <span className="card-title">{f.name}</span>
                <span className="card-sub">{f.role}</span>
              </span>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
