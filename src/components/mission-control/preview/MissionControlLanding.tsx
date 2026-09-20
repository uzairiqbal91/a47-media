'use client'

import Link from 'next/link'
import {
  ArrowRight,
  Check,
  CircleGauge,
  Clock3,
  MessageSquareText,
  Sparkles,
} from 'lucide-react'
import { FadeUpOnScroll } from '@/components/marketing/motion/fadeUpOnScroll'

const experienceHref = '/mission-control/preview/clients'
const callToActionClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-sm transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transform-none'

function ProductWindow() {
  return (
    <figure className="relative" aria-label="Mission Control bringing client work into one view">
      <div className="absolute -inset-4 rounded-[2rem] bg-primary/[0.06] blur-2xl" aria-hidden="true" />
      <div className="relative overflow-hidden rounded-[1.6rem] border border-border bg-card shadow-[0_28px_80px_rgba(20,20,20,0.14)]">
        <div className="flex h-11 items-center gap-1.5 border-b border-border px-4" aria-hidden="true">
          <span className="h-2 w-2 rounded-full bg-border" />
          <span className="h-2 w-2 rounded-full bg-border" />
          <span className="h-2 w-2 rounded-full bg-primary/70" />
          <span className="ml-3 text-[11px] font-semibold text-muted-foreground">Mission Control</span>
        </div>
        <div className="grid min-h-[21rem] grid-cols-[7.5rem_1fr] sm:grid-cols-[10rem_1fr]" aria-hidden="true">
          <div className="border-r border-border bg-muted/35 p-3 sm:p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Clients</p>
            {['Meranti Coffee', 'Lumen Health', 'Northbank Homes'].map((client, index) => (
              <div key={client} className={`mt-3 rounded-xl px-2.5 py-2 text-[10px] font-medium sm:text-xs ${index === 0 ? 'bg-primary/10 text-primary' : 'text-muted-foreground'}`}>
                {client}
              </div>
            ))}
          </div>
          <div className="p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xl font-semibold text-foreground">Today</p>
                <p className="mt-1 text-[10px] text-muted-foreground sm:text-xs">Your next decisions, already prioritised.</p>
              </div>
              <span className="rounded-full bg-primary/10 px-2 py-1 text-[9px] font-semibold text-primary sm:text-[10px]">3 need you</span>
            </div>
            <div className="mt-5 space-y-3">
              {[
                ['Cold-brew launch', 'Ready for review'],
                ['Weekend tasting', 'Edits received'],
                ['Meet the roaster', 'Scheduled · Tomorrow'],
              ].map(([title, status], index) => (
                <div key={title} className={`rounded-xl border border-border bg-background p-3 ${index === 0 ? 'animate-float-subtle' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold text-foreground sm:text-sm">{title}</p>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                  </div>
                  <p className="mt-1 text-[9px] text-muted-foreground sm:text-[11px]">{status}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <figcaption className="sr-only">A client list beside a prioritised queue for today.</figcaption>
    </figure>
  )
}

function AttentionView() {
  return (
    <div className="grid gap-3 rounded-[1.6rem] border border-border bg-card p-4 shadow-[0_18px_50px_rgba(20,20,20,0.08)] sm:grid-cols-3 sm:p-5" aria-hidden="true">
      {[
        { value: '4', label: 'Active clients', icon: CircleGauge },
        { value: '8', label: 'Needs review', icon: MessageSquareText },
        { value: '14', label: 'Scheduled', icon: Clock3 },
      ].map(({ value, label, icon: Icon }, index) => (
        <div key={label} className={`rounded-2xl border border-border bg-background p-4 ${index === 1 ? 'sm:-translate-y-2' : ''}`}>
          <Icon className="h-4 w-4 text-primary" />
          <p className="mt-6 text-3xl font-semibold text-foreground">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{label}</p>
        </div>
      ))}
    </div>
  )
}

function WorkflowView() {
  return (
    <div className="rounded-[1.6rem] border border-border bg-card p-5 shadow-[0_18px_50px_rgba(20,20,20,0.08)] sm:p-7" aria-hidden="true">
      <div className="grid gap-3 sm:grid-cols-4">
        {['Direction', 'Draft', 'Review', 'Scheduled'].map((step, index) => (
          <div key={step} className="relative">
            <div className={`flex min-h-24 flex-col justify-between rounded-2xl border p-4 ${index === 3 ? 'border-primary/30 bg-primary/[0.06]' : 'border-border bg-background'}`}>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                {index === 3 ? <Check className="h-3.5 w-3.5 text-primary" /> : index + 1}
              </span>
              <p className="text-xs font-semibold text-foreground">{step}</p>
            </div>
            {index < 3 && <ArrowRight className="absolute -right-2.5 top-1/2 z-10 hidden h-4 w-4 -translate-y-1/2 text-muted-foreground sm:block" />}
          </div>
        ))}
      </div>
    </div>
  )
}

function AgentView() {
  return (
    <div className="rounded-[1.6rem] border border-border bg-card p-5 shadow-[0_18px_50px_rgba(20,20,20,0.08)] sm:p-7" aria-hidden="true">
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-foreground px-4 py-3 text-xs leading-relaxed text-background sm:text-sm">
        Move the cold-brew launch to Friday and update the client.
      </div>
      <div className="mt-4 max-w-[88%] rounded-2xl rounded-bl-md bg-muted px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground sm:text-sm">
          <Sparkles className="h-4 w-4 text-primary" /> Done
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">The launch is scheduled for Friday. I also prepared the client update for your review.</p>
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-[11px] font-medium text-foreground">
          <Check className="h-3.5 w-3.5 text-primary" /> Schedule updated
        </div>
      </div>
    </div>
  )
}

const sections = [
  {
    eyebrow: 'One clear queue',
    title: 'See what needs you now.',
    body: 'Client health, review requests, and scheduled work come together in one calm view—ordered around the decisions only you can make.',
    visual: <AttentionView />,
  },
  {
    eyebrow: 'One connected workflow',
    title: 'Move from direction to scheduled.',
    body: 'Keep brand context, drafts, feedback, and publishing plans connected as work moves forward.',
    visual: <WorkflowView />,
  },
  {
    eyebrow: 'One capable partner',
    title: 'An agent that understands the work.',
    body: 'Ask for an outcome in plain language. The agent works with the client context and leaves every important decision with you.',
    visual: <AgentView />,
  },
] as const

export function MissionControlLanding() {
  return (
    <div className="overflow-hidden bg-background">
      <section className="mx-auto grid min-h-[calc(100dvh-7rem)] max-w-7xl items-center gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:px-12 lg:py-20">
        <FadeUpOnScroll>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Mission Control</p>
          <h1 className="mt-5 max-w-xl text-5xl font-semibold leading-[0.98] tracking-[-0.035em] text-foreground sm:text-6xl lg:text-7xl">
            Run every client from one place.
          </h1>
          <p className="mt-6 max-w-lg text-base leading-7 text-muted-foreground sm:text-lg">
            A command centre for client work—bringing priorities, content, context, and your agent into one focused workspace.
          </p>
          <Link href={experienceHref} className={`${callToActionClass} mt-8`}>
            Preview <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </FadeUpOnScroll>
        <FadeUpOnScroll delayMs={120}>
          <ProductWindow />
        </FadeUpOnScroll>
      </section>

      <div className="border-y border-border bg-muted/25">
        {sections.map((section, index) => (
          <section key={section.title} className="mx-auto grid max-w-7xl items-center gap-10 border-b border-border px-5 py-20 last:border-b-0 sm:px-8 lg:grid-cols-2 lg:px-12 lg:py-28">
            <FadeUpOnScroll className={index % 2 === 1 ? 'lg:order-2' : undefined}>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">{section.eyebrow}</p>
              <h2 className="mt-4 max-w-lg text-4xl font-semibold leading-tight tracking-tight text-foreground sm:text-5xl">{section.title}</h2>
              <p className="mt-5 max-w-lg text-base leading-7 text-muted-foreground">{section.body}</p>
            </FadeUpOnScroll>
            <FadeUpOnScroll delayMs={100} className={index % 2 === 1 ? 'lg:order-1' : undefined}>
              {section.visual}
            </FadeUpOnScroll>
          </section>
        ))}
      </div>

      <section className="mx-auto max-w-4xl px-5 py-24 text-center sm:px-8 lg:py-32">
        <FadeUpOnScroll>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Mission Control</p>
          <h2 className="mt-4 text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">The work is moving. Stay ahead of it.</h2>
          <Link href={experienceHref} className={`${callToActionClass} mt-8`}>
            Preview <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </FadeUpOnScroll>
      </section>
    </div>
  )
}
