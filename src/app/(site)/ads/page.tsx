import type { Metadata } from 'next'
import { AdsLeadForm } from '@/components/ads/AdsLeadForm'
import { AdsSamples } from '@/components/ads/AdsSamples'
import { FAQ, PLANS, SAMPLE_ADS, STATS, STEPS } from '@/components/ads/ads-content'
import '@/components/ads/ads.css'

const title = 'Ad testing studio: 30 new ads a week'
const description =
  'For e-commerce brands and app advertisers on Meta and TikTok: fresh test ads built from what already wins for you. Get 5 free sample ads.'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/ads' },
  openGraph: { title: `${title} | A47 Media`, description, url: '/ads' },
}

// ENG-1811 — the ad-testing studio's lead page (restart bet in ENG-1810). It has one job: get a
// performance advertiser to ask for 5 free sample ads. The form is in the hero; every later section
// answers a reason not to fill it in, and the last one sends the visitor back up to it.
export default function AdsPage() {
  return (
    <div className="ads">
      <section className="wrap ads-hero" aria-labelledby="ads-title">
        <div className="ads-hero-text">
          <p className="eyebrow">For e-commerce brands and app advertisers</p>
          <h1 id="ads-title">Never run out of ads to test.</h1>
          <p className="lede">
            Your best ad wears out in weeks. We make the next batch every week, built from what already wins for you
            and what is working in your category. Each ad costs less than a third of a creator video.
          </p>
          <ul className="ads-proof" aria-label="What you get">
            <li><b>30 ads</b> in 7 days</li>
            <li><b>6+ angles</b> per batch</li>
            <li><b>About $50</b> an ad</li>
          </ul>
        </div>
        <div className="ads-hero-form" id="get-samples">
          <AdsLeadForm />
        </div>
      </section>

      <section className="wrap ads-strip" aria-label="Example ads">
        <AdsSamples ads={SAMPLE_ADS.slice(0, 4)} compact />
        <p className="ads-caption">Example ads for made-up brands, made by our studio. Turn on sound on any card to hear it.</p>
      </section>

      <section className="band ads-why" aria-labelledby="ads-why-title">
        <div className="wrap">
          <h2 id="ads-why-title">Winning ads don’t last. Testing is the job.</h2>
          <div className="ads-stats">
            {STATS.map((s) => (
              <div className="ads-stat" key={s.figure}>
                <b>{s.figure}</b>
                <p>{s.line}</p>
                <a href={s.href} target="_blank" rel="noopener noreferrer">
                  {s.source}<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="wrap ads-sec" aria-labelledby="ads-gallery-title">
        <div className="ads-head">
          <p className="eyebrow">Many angles, one brief</p>
          <h2 id="ads-gallery-title">One week of tests looks like this.</h2>
          <p className="lede">The same idea, told seven ways. Your audience tells us which one wins, and the next batch starts from there.</p>
        </div>
        <AdsSamples ads={SAMPLE_ADS} />
      </section>

      <section className="wrap ads-sec" aria-labelledby="ads-how-title">
        <div className="ads-head">
          <p className="eyebrow">How it works</p>
          <h2 id="ads-how-title">Three steps, then every week.</h2>
        </div>
        <ol className="ads-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="ads-step-n" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap ads-sec" aria-labelledby="ads-price-title">
        <div className="ads-head">
          <p className="eyebrow">Pricing</p>
          <h2 id="ads-price-title">Start free. Pay when it works for you.</h2>
          <p className="lede">A creator video costs $150 to $300. A pilot ad from us costs about $50.</p>
        </div>
        <div className="ads-plans">
          {PLANS.map((p) => (
            <div className={`ads-plan${p.featured ? ' featured' : ''}`} key={p.name}>
              <h3>{p.name}</h3>
              <p className="ads-price"><b>{p.price}</b>{p.unit && <span> {p.unit}</span>}</p>
              <ul>
                {p.lines.map((l) => <li key={l}>{l}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap ads-sec ads-founding" aria-labelledby="ads-founding-title">
        <div>
          <p className="eyebrow">Founding customers</p>
          <h2 id="ads-founding-title">We’re taking our first ten advertisers.</h2>
        </div>
        <div className="ads-founding-text">
          <p>This is a new service from A47 Media, the team behind an AI media platform that makes video, images and voice. We have no case studies to show you yet, so we’d rather show you your own ads. That’s why the samples are free.</p>
          <p>The first ten advertisers work directly with the founders, and what we learn together shapes the service.</p>
        </div>
      </section>

      <section className="wrap ads-sec" aria-labelledby="ads-faq-title">
        <div className="ads-head">
          <h2 id="ads-faq-title">Questions</h2>
        </div>
        <div className="ads-faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="wrap ads-final" aria-labelledby="ads-final-title">
        <h2 id="ads-final-title">See your brand’s next ads before you pay for any.</h2>
        <a className="pill" href="#get-samples">Get 5 free sample ads <span aria-hidden="true">↑</span></a>
      </section>
    </div>
  )
}
