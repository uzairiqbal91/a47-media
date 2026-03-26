import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { FeatureRow } from '@/components/marketing/FeatureRow'
import { MarketingCTA } from '@/components/marketing/MarketingCTA'

export const metadata: Metadata = { title: 'Canvas' }

const formats = [
  { name: 'Video', icon: '/marketing/platform/canvas/icon-video.svg', desc: 'Branded video from any text source' },
  { name: 'Podcast', icon: '/marketing/platform/canvas/icon-podcast.svg', desc: 'AI-voiced episodes from articles' },
  { name: 'Article', icon: '/marketing/platform/canvas/icon-article.svg', desc: 'Long-form in your house style' },
  { name: 'Carousel', icon: '/marketing/platform/canvas/icon-carousel.svg', desc: 'Multi-slide social content' },
  { name: 'Newsletter', icon: '/marketing/platform/canvas/icon-newsletter.svg', desc: 'Formatted email-ready layouts' },
  { name: 'Short-form', icon: '/marketing/platform/canvas/icon-shortform.svg', desc: 'Social posts per platform' },
  { name: 'Long-form', icon: '/marketing/platform/canvas/icon-longform.svg', desc: 'Reports, briefs, whitepapers' },
]

export default function CanvasPage() {
  return (
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-20 pb-20">
          <div className="flex flex-col lg:flex-row items-start gap-10 lg:gap-16 xl:gap-24">
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-6 py-2 font-sans text-[14px] font-bold text-marketing-navy">
                Canvas
              </span>

              <h1 className="mt-8 font-display text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-foreground">
                One input. Seven formats. Seconds.
              </h1>

              <p className="mt-8 font-sans text-[16px] font-medium leading-[28px] text-foreground">
                Canvas takes any source — a URL, a brief, a document and
                generates video, podcasts, articles, carousels, newsletters,
                short-form, and long-form content. In your brand voice. Using
                your templates.
              </p>

              <Link
                href="/contact"
                className="mt-8 inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-3 font-sans text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            <div className="relative h-[300px] w-full lg:h-[412px] lg:w-[621px] lg:shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/canvas/hero-picture.png"
                alt="Canvas content generation"
                fill
                sizes="(max-width: 1024px) 100vw, 621px"
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Format Icons ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-24">
        <h2 className="text-center font-display text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-foreground">
          Every format your content operation needs
        </h2>

        <div className="mt-12 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4">
          {formats.map((f) => (
            <div key={f.name} className="flex flex-col items-center rounded-[10px] bg-card px-2.5 py-6 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
              <div className="flex h-[40px] w-[40px] items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.icon} alt={f.name} className="h-[40px] w-[40px] object-contain" />
              </div>
              <span className="mt-2 font-sans text-[14px] font-bold text-marketing-navy">
                {f.name}
              </span>
              <span className="mt-0 font-sans text-[12px] font-medium leading-[18px] text-marketing-text-secondary text-center">
                {f.desc}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Feed any input ── */}
      <FeatureRow
        title="Feed any input"
        description="A news article, a product page, a meeting transcript, a competitor report. Canvas treats any source as raw material. No reformatting required."
        imageSrc="/marketing/platform/canvas/illust-feature-1.png"
        imageAlt="Feed any input"
        bgColor="#F4EDFF"
      />

      {/* ── Templates and brand voice ── */}
      <FeatureRow
        title="Templates and brand voice applied automatically"
        description="Every output uses your templates, your visual identity, and your brand voice via Imprint. No manual styling. No brand inconsistency."
        imageSrc="/marketing/platform/canvas/illust-feature-2.png"
        imageAlt="Templates and brand voice"
        imagePosition="left"
        bgColor="#F4EDFF"
      />

      {/* ── Ready to publish ── */}
      <FeatureRow
        title="Ready to publish or ready to review"
        description="Configure Canvas for full automation or editorial oversight. Content can publish directly via Resonance or queue for your team's review. You choose the workflow."
        imageSrc="/marketing/platform/canvas/illust-feature-3.png"
        imageAlt="Ready to publish or review"
        bgColor="#F4EDFF"
      />

      {/* ── CTA ── */}
      <MarketingCTA
        heading="See what Canvas produces from your sources."
        description="Bring a URL. We'll generate every format in your brand voice."
        bgColor="#D5BAFF"
      />
    </div>
  )
}
