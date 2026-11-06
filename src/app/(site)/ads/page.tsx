import type { Metadata } from 'next'
import { SITE_OG_IMAGE } from '@/lib/seo/site'
import { AdsLeadForm } from '@/components/ads/AdsLeadForm'
import { AdsSamples } from '@/components/ads/AdsSamples'
import { FAQ, PLANS, SAMPLE_ADS, STATS, STEPS, adsSchema } from '@/components/ads/ads-content'
import '@/components/ads/ads.css'

// Copy v2 (Fish, 2 Nov): every section carries a phrase advertisers search for
// (01_Strategy/Ad-Studio_Gap-Analysis-and-Keywords_v1_2026-11-02.md, part B).
const title = 'AI UGC Video Ads for Meta: 30 New Ads a Week'
const description =
  'A video ads agency for e-commerce brands. 30 AI UGC ads a week, six angles, hand-edited, about $50 an ad. Get 5 free sample ads for your store, no call, no card.'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/ads' },
  // A page that sets its own openGraph drops the file-convention image, so list it (ENG-1461).
  openGraph: { title: `${title} | A47 Media`, description, url: '/ads', images: [SITE_OG_IMAGE] },
}

// ENG-1811 — the ad-testing studio's lead page (restart bet in ENG-1810). It has one job: get a
// performance advertiser to ask for 5 free sample ads. The form is in the hero; every later section
// answers a reason not to fill it in, and the last one sends the visitor back up to it.
export default function AdsPage() {
  return (
    <div className="ats">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(adsSchema()) }} />

      <section className="wrap ats-hero" aria-labelledby="ats-title">
        <div className="ats-hero-text">
          <p className="eyebrow">A video ads agency for e-commerce brands</p>
          <h1 id="ats-title">AI UGC video ads for Meta. Thirty new ones a week.</h1>
          <p className="lede">
            Never run out of ads to test. Send your store link, get 5 free sample ads in two working days, then a fresh
            batch every week built from what wins.
          </p>
          <ul className="ats-proof" aria-label="What you get">
            <li><b>5 free</b> sample ads, no call, no card</li>
            <li><b>6+ angles</b> with several hooks each</li>
            <li><b>Hand-edited</b> and yours to run</li>
            <li><b>About $50</b> an ad on the pilot</li>
          </ul>
        </div>
        <div className="ats-hero-form" id="get-samples">
          <AdsLeadForm />
        </div>
      </section>

      <section className="wrap ats-strip" aria-label="Example ads">
        <AdsSamples ads={SAMPLE_ADS.slice(0, 4)} compact />
      </section>

      <section className="band ats-why" aria-labelledby="ats-why-title">
        <div className="wrap">
          <p className="eyebrow">Why thirty a week</p>
          <h2 id="ats-why-title">Creative fatigue is the job.</h2>
          <p className="lede">Winning ads wear out. The brands that keep scaling treat ad creative testing as a weekly habit, not a quarterly shoot.</p>
          <div className="ats-stats">
            {STATS.map((s) => (
              <div className="ats-stat" key={s.figure}>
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

      <section className="wrap ats-sec" aria-labelledby="ats-gallery-title">
        <div className="ats-head">
          <p className="eyebrow">Many angles, one brief</p>
          <h2 id="ats-gallery-title">One week of ad creative testing looks like this.</h2>
          <p className="lede">
            The same product, told nine ways: presenter testimonial, product motion, us vs them, problem to solution, before
            and after, app screen, unboxing, meme, green screen. Each angle gets two or three hooks. Your audience says
            which wins, and the next batch starts there.
          </p>
        </div>
        <AdsSamples ads={SAMPLE_ADS} />
      </section>

      <section className="wrap ats-sec" aria-labelledby="ats-how-title">
        <div className="ats-head">
          <p className="eyebrow">How it works</p>
          <h2 id="ats-how-title">Three steps, then every week.</h2>
        </div>
        <ol className="ats-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="ats-step-n" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap ats-sec" aria-labelledby="ats-price-title">
        <div className="ats-head">
          <p className="eyebrow">Pricing</p>
          <h2 id="ats-price-title">Start free. Pay when an ad works.</h2>
          <p className="lede">
            A UGC creator charges $150 to $300 a video. An AI UGC generator gives you a talking avatar for about $10. A pilot
            ad from us is about $50: the angle, the hook, the edit and the read-out included.
          </p>
        </div>
        <div className="ats-plans">
          {PLANS.map((p) => (
            <div className={`ats-plan${p.featured ? ' featured' : ''}`} key={p.name}>
              <h3>{p.name}</h3>
              <p className="ats-price"><b>{p.price}</b>{p.unit && <span> {p.unit}</span>}</p>
              <ul>
                {p.lines.map((l) => <li key={l}>{l}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap ats-sec ats-founding" aria-labelledby="ats-founding-title">
        <div>
          <p className="eyebrow">Founding customers</p>
          <h2 id="ats-founding-title">We’re taking our first ten advertisers.</h2>
        </div>
        <div className="ats-founding-text">
          <p>This is a new service from A47 Media, the team behind an AI media platform that makes video, images and voice. We have no case studies yet, so we’d rather show you your own ads. That’s why the samples are free.</p>
          <p>The first ten advertisers work directly with the founders, and what we learn together shapes the service.</p>
        </div>
      </section>

      <section className="wrap ats-sec" aria-labelledby="ats-faq-title">
        <div className="ats-head">
          <h2 id="ats-faq-title">Questions</h2>
        </div>
        <div className="ats-faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="wrap ats-final" aria-labelledby="ats-final-title">
        <h2 id="ats-final-title">See your store’s next video ads before you pay for any.</h2>
        <a className="pill" href="#get-samples">Get 5 free sample ads <span aria-hidden="true">↑</span></a>
      </section>
    </div>
  )
}
