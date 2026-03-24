import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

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
    <div className="bg-[#FAFAFC]">
      {/* ── Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-[1571px] px-[100px] pt-[81px] pb-[80px]">
          <div className="flex items-start gap-[116px]">
            <div className="w-[721px] shrink-0">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Canvas
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px] text-black">
                One input. Seven formats. Seconds.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Canvas takes any source — a URL, a brief, a document and
                generates video, podcasts, articles, carousels, newsletters,
                short-form, and long-form content. In your brand voice. Using
                your templates.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            <div className="relative h-[412px] w-[621px] shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/canvas/hero-picture.png"
                alt="Canvas content generation"
                fill
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Format Icons ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
          Every format your content operation needs
        </h2>

        <div className="mt-[48px] grid grid-cols-7 gap-[16px]">
          {formats.map((f) => (
            <div key={f.name} className="flex flex-col items-center rounded-[10px] bg-white px-[10px] py-[24px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
              <div className="flex h-[40px] w-[40px] items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.icon} alt={f.name} className="h-[40px] w-[40px] object-contain" />
              </div>
              <span className="mt-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                {f.name}
              </span>
              <span className="mt-[0px] font-['Montserrat',sans-serif] text-[12px] font-medium leading-[18px] text-[#4E5068] text-center">
                {f.desc}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Feed any input ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Feed any input
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              A news article, a product page, a meeting transcript, a competitor
              report. Canvas treats any source as raw material. No reformatting
              required.
            </p>
          </div>
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/canvas/illust-feature-1.png"
              alt="Feed any input"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Templates and brand voice ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/canvas/illust-feature-2.png"
              alt="Templates and brand voice applied automatically"
              fill
              className="object-contain"
            />
          </div>
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Templates and brand voice applied automatically
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Every output uses your templates, your visual identity, and your
              brand voice via Imprint. No manual styling. No brand
              inconsistency.
            </p>
          </div>
        </div>
      </section>

      {/* ── Ready to publish ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Ready to publish or ready to review
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Configure Canvas for full automation or editorial oversight.
              Content can publish directly via Resonance or queue for your
              team&apos;s review. You choose the workflow.
            </p>
          </div>
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/canvas/illust-feature-3.png"
              alt="Ready to publish or ready to review"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden bg-[#D5BAFF]">
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }}
        />
        <div className="relative mx-auto max-w-[1571px] px-[100px] py-[80px]">
          <div className="flex flex-col items-center gap-[24px] text-center">
            <span className="inline-block rounded-[20px] bg-[#12122E] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
              Get Started
            </span>

            <h2 className="inline-block bg-white px-[29px] py-[8px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              See what Canvas produces from your sources.
            </h2>

            <p className="inline-block bg-white px-[22px] py-[9px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Bring a URL. We&apos;ll generate every format in your brand voice.
            </p>

            <Link
              href="/contact"
              className="mt-[24px] inline-block rounded-[8px] bg-[#FF3C51] px-[80px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
            >
              Get a Demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
