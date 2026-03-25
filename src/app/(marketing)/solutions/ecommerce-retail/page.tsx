import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'

export const metadata: Metadata = { title: 'E-Commerce & Retail' }

export default function EcommerceRetailPage() {
  return (
    <div className="min-h-screen bg-marketing-bg">
      {/* ============================================
          HERO
          ============================================ */}
      <section className="bg-[#FFE4B3]">
        <div className="mx-auto flex max-w-7xl flex-col items-center gap-4 px-5 py-[80px] sm:px-8 md:px-12 lg:flex-row lg:px-24">
          {/* Left text */}
          <div className="flex w-full flex-col gap-8 lg:w-[721px] lg:shrink-0">
            <div className="inline-flex self-start rounded-[20px] bg-white px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-[#E7463C]">
                E-commerce &amp; Retail
              </span>
            </div>

            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
              Every product. Every channel. Automatically.
            </h1>

            <p className="font-['Montserrat',sans-serif] text-[20px] font-medium leading-7 text-black">
              A47 generates product content, campaign assets, and social posts
              at scale. From your catalogue data, in your brand voice, published
              across every platform.
            </p>

            <div>
              <Link
                href="/contact"
                className="inline-flex w-full items-center justify-center rounded-[8px] border border-marketing-navy bg-marketing-surface-light px-8 py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-marketing-navy shadow-[0px_10px_15px_-3px_rgba(175,176,188,0.2),0px_4px_6px_-4px_rgba(175,176,188,0.2)] transition-opacity hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
              >
                Get a Retail Roadmap
              </Link>
            </div>
          </div>

          {/* Right hero image */}
          <div className="relative h-[300px] w-full md:h-[412px] lg:w-[621px] lg:shrink-0">
            <Image
              src="/marketing/solutions/ecommerce-retail/hero.png"
              alt="E-commerce content automation"
              fill
              priority
              sizes="(max-width: 1024px) 100vw, 621px"
              className="object-cover"
            />
          </div>
        </div>
      </section>

      {/* ============================================
          PROBLEM STATEMENT
          ============================================ */}
      <section className="bg-marketing-bg py-24">
        <div className="mx-auto flex max-w-[960px] items-center justify-center bg-white px-6 py-[80px] sm:px-12">
          <div className="flex flex-1 flex-col gap-6 items-start">
            <h2 className="w-full text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
              Your catalogue grows faster
              <br />
              than your content team.
            </h2>
            <div className="flex w-full items-center justify-center px-4 sm:px-10">
              <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                New products drop weekly. Each one needs descriptions, social
                posts, campaign visuals, email features, and marketplace
                listings, across multiple channels, in multiple formats. Your
                content team is producing manually. Your agencies charge per
                asset. Your competitors are shipping faster with smaller teams.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          FEATURE SECTIONS
          ============================================ */}
      <section className="bg-marketing-bg">
        <div className="mx-auto flex max-w-6xl flex-col gap-32 px-6 py-24">
          {/* Canvas: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Canvas: Product content at scale
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Feed Canvas your product data: descriptions, images, specs and
                it generates social posts, carousel ads, email features,
                marketplace listings, and video content for every SKU.
                Automatically.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFE4B3] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/ecommerce-retail/canvas.png"
                alt="Canvas product content"
                width={300}
                height={300}
              />
            </div>
          </div>

          {/* Imprint: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFE4B3] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/ecommerce-retail/imprint.png"
                alt="Imprint brand consistency"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Imprint: Brand consistency across every touchpoint
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Whether it&apos;s your website, Instagram, email, or an article.
                Imprint ensures every piece of content matches your brand voice,
                visual guidelines, and tone. No manual QA.
              </p>
            </div>
          </div>

          {/* Resonance: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Resonance: Every platform, correctly formatted
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Product launches hit your website, social channels, email list,
                and marketplace listings simultaneously. Each platform gets the
                right format, the right dimensions, the right copy length.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFE4B3] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/ecommerce-retail/resonance.png"
                alt="Resonance multi-platform"
                width={300}
                height={300}
              />
            </div>
          </div>

          {/* Corecast: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFE4B3] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/ecommerce-retail/corecast.png"
                alt="Corecast competitor monitoring"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Corecast: Competitor and trend monitoring
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Track competitor pricing, product launches, and market trends in
                real time. Corecast surfaces opportunities your merchandising
                team can act on before the competition.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          STATS ROW
          ============================================ */}
      <section
        className="px-5 py-[120px] sm:px-8 md:px-12 lg:px-24"
        style={{
          backgroundImage:
            'linear-gradient(180deg, rgba(255,228,179,0) 0%, #FFE4B3 20%, #FFE4B3 80%, rgba(255,228,179,0) 100%)',
        }}
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-6 md:flex-row">
          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                100+ product posts per month without a content team
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                Canvas generates social content from catalogue data. Resonance
                distributes to every channel. Social manager oversees instead of
                creates.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                Product launches across 6 channels in one click
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                New drop goes live on website, Instagram, email, TikTok,
                marketplace, and ads. Simultaneously &amp; correctly formatted
                for each.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                Seasonal campaigns produced in hours, not weeks
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                Feed Canvas the campaign brief. It generates every asset:
                social, email, web, video. In your brand voice. Your team
                reviews and launches.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          CTA SECTION
          ============================================ */}
      <section className="relative overflow-hidden px-5 py-[80px] sm:px-8 md:px-12 lg:px-24">
        {/* Background */}
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <div className="absolute inset-0 bg-[#FFE4B3]" />
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage: 'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />
        </div>

        <div className="relative flex flex-col items-center gap-6">
          <div className="flex w-full max-w-3xl flex-col items-center gap-6">
            {/* Get Started pill */}
            <div className="rounded-[20px] border border-black bg-marketing-navy px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-white">
                Get Started
              </span>
            </div>

            {/* Heading + description on white */}
            <div className="flex flex-col items-center">
              <div className="bg-white px-[29px] py-2">
                <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
                  See how we can help you Brand
                </h2>
              </div>
              <div className="w-full bg-white px-[22px] py-[9px]">
                <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                  Bring your sources, your brand guidelines, and your toughest
                  content challenge. We&apos;ll show you what A47 produces. In
                  your voice, across every format, published everywhere.
                </p>
              </div>
            </div>
          </div>

          <Link
            href="/contact"
            className="w-full rounded-[8px] bg-marketing-red px-8 py-3 text-center font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
