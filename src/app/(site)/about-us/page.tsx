import type { Metadata } from 'next'
import { WhatWeDoCards, TeamSection } from '@/components/about/AboutCards'
import { AboutIllustration } from '@/components/about/AboutIllustration'
import { PlayInView, ScrollReveal } from '@/components/about/PlayInView'
import { TalkForm } from '@/components/about/TalkForm'
import Map from '@/components/ui/map'
import {
  OPENING_SENTENCE,
  META,
  MAIN_CTA,
  STUDIO_CTA,
  HERO_CTAS,
  LOGOS_LINE,
  CLIENT_LOGOS,
  DIFFERENT_POINTS,
  WHO_FOR_NOTE,
  STORY_POINTS,
  CLIENT_COUNTRIES,
  CLIENT_COUNTRY_MARKERS,
  FOUNDERS,
  TEAM_INTRO,
  FAQ,
  CLOSING_LINE,
  MISSION_CONTROL_SERVICES,
  STUDIO_SERVICES,
} from '@/components/about/about-content'
import '@/components/about/about.css'

// /about-us (ENG-1300): Fish's Page A from the Claude Design canvas (15 Oct), with Andre's brief
// as the copy source. Server-rendered; the service cards, the scroll reveal, the numbers' animation
// and the closing box are the client islands.

export const metadata: Metadata = {
  title: { absolute: META.title },
  description: META.description,
  alternates: { canonical: '/about-us' },
  openGraph: { title: META.title, description: META.description, url: '/about-us' },
}

type WallImage = { src: string; shape: 'p' | 'l' | 's' }
const WALL: WallImage[][] = [
  [
    { src: '/landing/goldgown.jpg', shape: 'p' },
    { src: '/landing/caferush.jpg', shape: 'l' },
    { src: '/landing/spicesouk.jpg', shape: 'p' },
    { src: '/marketing/agentic-newstoom/myco-poster.jpg', shape: 'l' },
    { src: '/landing/serumreview.jpg', shape: 'p' },
  ],
  [
    { src: '/landing/desertresort.jpg', shape: 'l' },
    { src: '/marketing/agentic-newstoom/timebeam-poster.jpg', shape: 's' },
    { src: '/landing/liquidmetal.jpg', shape: 'l' },
    { src: '/landing/palmride.jpg', shape: 'p' },
    { src: '/marketing/agentic-newstoom/daman-poster.jpg', shape: 'l' },
  ],
  [
    { src: '/landing/plateddish.jpg', shape: 'l' },
    { src: '/landing/goldgown.jpg', shape: 'p' },
    { src: '/about/mc-draft.webp', shape: 'l' },
    { src: '/landing/spicesouk.jpg', shape: 'p' },
    { src: '/landing/caferush.jpg', shape: 'l' },
  ],
]
const ROW_CLASS = ['a', 'b', 'c']

function Hero() {
  return (
    <section className="about-hero">
      <div className="wall" aria-hidden="true">
        {WALL.map((row, r) => (
          <div key={r} className={`row ${ROW_CLASS[r]}`}>
            {[...row, ...row].map((img, i) => (
              // eslint-disable-next-line @next/next/no-img-element -- decorative drifting wall
              <img key={i} className={img.shape} src={img.src} alt="" loading={r === 0 && i < 5 ? 'eager' : 'lazy'} decoding="async" />
            ))}
          </div>
        ))}
      </div>
      <div className="scrim" />
      <div className="wrap copy">
        <h1>About A47 Media</h1>
        <p className="lede">{OPENING_SENTENCE}</p>
        <div className="ctas">
          <a className="pill" href={HERO_CTAS.primary.href}>{HERO_CTAS.primary.label}</a>
          <a className="pill ghost-dark" href={HERO_CTAS.secondary.href}>{HERO_CTAS.secondary.label}</a>
        </div>
      </div>
    </section>
  )
}

function Logos() {
  return (
    <section className="logos" aria-label="Clients">
      <div className="wrap">
        <p data-scroll-reveal>{LOGOS_LINE}</p>
        <ul data-scroll-reveal data-reveal-delay="1">
          {CLIENT_LOGOS.map((l) => (
            <li key={l.alt}>
              {/* eslint-disable-next-line @next/next/no-img-element -- small logo files */}
              <img className={l.short ? 'short' : undefined} src={l.src} alt={l.alt} width={l.width} height={l.height} loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Different() {
  return (
    <section className="sec dark">
      <div className="wrap">
        <h2 data-scroll-reveal>What makes A47 Media different</h2>
        <div className="three">
          {DIFFERENT_POINTS.map((p, i) => (
            <article key={p.title} data-scroll-reveal data-reveal-delay={i}>
              <AboutIllustration kind={p.illustration} label={p.alt} />
              <h3>{p.title}</h3>
              <p>{p.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

function WhoFor() {
  return (
    <section className="sec">
      <div className="wrap">
        <h2 data-scroll-reveal>Who is A47 Media for?</h2>
        <p className="sub" data-scroll-reveal data-reveal-delay="1">{WHO_FOR_NOTE}</p>
        <div className="bento">
          <a className="wt span7" href={MAIN_CTA.href} data-scroll-reveal>
            <div className="wt-h"><h3><b>B2B companies</b> with a one-person marketing team, who approve posts instead of making them</h3><span className="arr" aria-hidden="true">&#8599;</span></div>
            <div className="wt-v v-b2b">
              {/* eslint-disable @next/next/no-img-element -- composed product shots */}
              <img className="cal" src="/about/mc-morning-brief.webp" alt="Mission Control's morning brief for Dhow Invoicing, a sample client" loading="lazy" decoding="async" />
              <img className="phone" src="/about/mc-instagram-post.webp" alt="An Instagram carousel for Dhow Invoicing, ready to approve" loading="lazy" decoding="async" />
            </div>
          </a>
          <a className="wt span5" href={STUDIO_CTA.href} data-scroll-reveal data-reveal-delay="1">
            <div className="wt-h"><h3><b>Creators and small brands</b> making launch, vlog and UGC-style videos</h3><span className="arr" aria-hidden="true">&#8599;</span></div>
            <div className="wt-v v-fan">
              <img src="/about/snack.webp" alt="UGC-style clip made in A47 Studio" loading="lazy" decoding="async" />
              <img src="/landing/goldgown.jpg" alt="Cinematic clip made in A47 Studio" loading="lazy" decoding="async" />
              <img src="/landing/palmride.jpg" alt="Vlog-style clip made in A47 Studio" loading="lazy" decoding="async" />
            </div>
          </a>
          <a className="wt span5" href={STUDIO_CTA.href} data-scroll-reveal>
            <div className="wt-h"><h3><b>Agencies</b> making video, images and voiceovers for their own clients</h3><span className="arr" aria-hidden="true">&#8599;</span></div>
            <div className="wt-v v-grid">
              <img src="/landing/plateddish.jpg" alt="Food image made in A47 Studio" loading="lazy" decoding="async" />
              <img src="/landing/spicesouk.jpg" alt="Market image made in A47 Studio" loading="lazy" decoding="async" />
              <img src="/landing/liquidmetal.jpg" alt="Product image made in A47 Studio" loading="lazy" decoding="async" />
              <img src="/landing/desertresort.jpg" alt="Travel image made in A47 Studio" loading="lazy" decoding="async" />
            </div>
          </a>
          <a className="wt span7" href={MAIN_CTA.href} data-scroll-reveal data-reveal-delay="1">
            <div className="wt-h"><h3><b>Publishers and media</b> in news, sports streaming and financial media, where the engine started</h3><span className="arr" aria-hidden="true">&#8599;</span></div>
            <div className="wt-v v-pub">
              <img className="news" src="/about/mena-newsroom.webp" alt="MENA Fintech Association newsroom run on A47" loading="lazy" decoding="async" />
              <img className="still" src="/marketing/agentic-newstoom/myco-poster.jpg" alt="Match-day content for Myco" loading="lazy" decoding="async" />
              {/* eslint-enable @next/next/no-img-element */}
            </div>
          </a>
        </div>
      </div>
    </section>
  )
}

// Chart geometry: a 320 x 140 plot, one series each, rust on charcoal.
const W = 320
const H = 140
function StoriesChart() {
  const last = STORY_POINTS[STORY_POINTS.length - 1]
  const x = (day: number) => (day / last.day) * W
  const y = (v: number) => H - (v / 33000) * (H - 12)
  const d = 'M' + STORY_POINTS.map((p) => `${x(p.day).toFixed(1)},${y(p.stories).toFixed(1)}`).join(' L')
  return (
    <svg className="chart" preserveAspectRatio="xMinYMid meet" viewBox={`0 -6 ${W} ${H + 24}`} role="img" aria-label="Researched stories by A47 News: 0 in December 2025, 20,620 by 28 June 2026, 32,939 by 12 October 2026">
      <path className="ar" d={`${d} L${W},${H} L0,${H} Z`} />
      <line className="base" x1="0" y1={H} x2={W} y2={H} />
      <path className="ln" d={d} />
      {STORY_POINTS.slice(1).map((p) => (
        <circle key={p.date} className="pt" cx={x(p.day).toFixed(1)} cy={y(p.stories).toFixed(1)} r="5">
          <title>{`${p.date}: ${p.stories.toLocaleString('en-US')} stories`}</title>
        </circle>
      ))}
      <text className="ax" x="0" y={H + 16}>Dec 2025</text>
      <text className="ax" x={W} y={H + 16} textAnchor="end">Oct 2026</text>
    </svg>
  )
}
function OutputsChart() {
  const h = (v: number) => (v / 9000) * (H - 10)
  return (
    <svg className="chart" preserveAspectRatio="xMinYMid meet" viewBox={`0 -6 ${W} ${H + 24}`} role="img" aria-label="Made on A47: more than 8,000 AI videos and more than 4,000 AI images">
      <line className="base" x1="0" y1={H} x2={W} y2={H} />
      <rect className="br" x="40" y={(H - h(8778)).toFixed(1)} width="96" height={h(8778).toFixed(1)} rx="4"><title>AI videos: more than 8,000</title></rect>
      <rect className="br b2" x="184" y={(H - h(4365)).toFixed(1)} width="96" height={h(4365).toFixed(1)} rx="4"><title>AI images: more than 4,000</title></rect>
      <text className="ax" x="88" y={H + 16} textAnchor="middle">Videos</text>
      <text className="ax" x="232" y={H + 16} textAnchor="middle">Images</text>
    </svg>
  )
}

function Numbers() {
  return (
    <section className="sec dark">
      <div className="wrap">
        <h2 data-scroll-reveal>By the numbers</h2>
        <PlayInView className="nums">
          <div className="nc">
            <StoriesChart />
            <p className="big" aria-hidden="true"><span className="cA" />,000<span className="plus">+</span></p>
            <p className="ncap"><span className="sr-only">More than 30,000 </span>researched stories produced by A47 News since December 2025</p>
          </div>
          <div className="nc">
            <OutputsChart />
            <p className="big" aria-hidden="true"><span className="cB" />,000<span className="plus">+</span></p>
            <p className="ncap"><span className="sr-only">More than 8,000 </span>AI videos made on the A47 Media platform, plus more than 4,000 AI images</p>
          </div>
          <div className="nc">
            <Map markers={CLIENT_COUNTRY_MARKERS} />
            <ul className="cty" aria-label="Client countries">
              {CLIENT_COUNTRIES.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <p className="big" aria-hidden="true"><span className="cC" /></p>
            <p className="ncap"><span className="sr-only">6 </span>countries where A47 Media has clients</p>
          </div>
        </PlayInView>
      </div>
    </section>
  )
}

function Faq() {
  return (
    <section className="sec ruled">
      <div className="wrap faq">
        <h2 data-scroll-reveal>Frequently asked questions</h2>
        <div className="qa" data-scroll-reveal data-reveal-delay="1">
          {FAQ.map((f, i) => (
            <details key={f.q} name="about-faq" open={i === 0}>
              <summary><h3>{f.q}</h3></summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

const SITE = 'https://a47media.com'
function JsonLd() {
  const founders = FOUNDERS.map((f) => ({ '@type': 'Person', name: f.name, jobTitle: f.role, sameAs: [f.linkedin] }))
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: 'A47 Media',
      url: SITE,
      logo: `${SITE}/marketing/logos/header-logo.svg`,
      description: OPENING_SENTENCE,
      foundingDate: '2025',
      founder: founders,
      address: { '@type': 'PostalAddress', addressLocality: 'Dubai', addressCountry: 'AE' },
      sameAs: [
        'https://www.linkedin.com/company/a47-news-network/',
        'https://www.instagram.com/a47_media',
        'https://www.instagram.com/a47news.ai/',
        'https://x.com/a47news_ai',
      ],
    },
    {
      '@type': 'Service',
      name: 'Mission Control',
      serviceType: 'Done-for-you content team',
      provider: { '@id': `${SITE}/#organization` },
      description: MISSION_CONTROL_SERVICES[0].delivered,
      areaServed: ['AE', 'PK', 'US', 'GB', 'SG', 'MY'],
    },
    {
      '@type': 'SoftwareApplication',
      name: 'A47 Studio',
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web',
      description: STUDIO_SERVICES.map((s) => s.delivered).join(' '),
      publisher: { '@id': `${SITE}/#organization` },
      offers: [
        { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Creator', price: '19', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Editor', price: '49', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Producer', price: '99', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Publisher', price: '300', priceCurrency: 'USD' },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'About us', item: `${SITE}/about-us` },
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ]
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output is safe here: every value is a constant from about-content.ts.
      dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c') }}
    />
  )
}

export default function AboutUsPage() {
  return (
    <ScrollReveal className="about">
      <JsonLd />
      <Hero />
      <Logos />
      <section className="sec" id="what-we-do">
        <div className="wrap sec-head-center">
          <h2 data-scroll-reveal>What A47 Media does</h2>
          <p className="sub" data-scroll-reveal data-reveal-delay="1">Same engine, two ways in.</p>
          <WhatWeDoCards />
        </div>
      </section>
      <Different />
      <WhoFor />
      <Numbers />
      <section className="sec">
        <div className="wrap">
          <TeamSection intro={TEAM_INTRO} />
        </div>
      </section>
      <Faq />
      <section className="sec ruled closing">
        <div className="wrap closing-grid" data-scroll-reveal>
          <h2>{CLOSING_LINE}</h2>
          <TalkForm />
        </div>
      </section>
    </ScrollReveal>
  )
}
