import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PricingExplorer } from '@/components/pricing/PricingExplorer'
import { META, FAQ, PLANS, MISSION_CONTROL, STUDIO, EVERY_PLAN_INCLUDES, yearlyPrice } from '@/components/pricing/pricing-content'
import { NOT_FOUND_METADATA } from '@/components/site/not-found-content'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import '@/components/pricing/pricing.css'
import { SITE_OG_IMAGE } from '@/lib/seo/site'

// /pricing (ENG-1301): Fish's S2 "Night studio" from the pricing canvas (16 Oct), copy from Andre's
// 12 Oct brief. Server-rendered; the switch, plan picker and reel are one client island. On in
// production since Fish's 19 Oct call; PRICING_PAGE_ENABLED=false turns it off (see isPricingPageEnabled).

export const dynamic = 'force-dynamic' // the gate reads the environment at request time

export async function generateMetadata(): Promise<Metadata> {
  if (!isPricingPageEnabled()) return NOT_FOUND_METADATA
  return {
    title: { absolute: META.title },
    description: META.description,
    alternates: { canonical: '/pricing' },
    openGraph: { title: META.title, description: META.description, url: '/pricing', images: [SITE_OG_IMAGE] },
  }
}

const SITE = 'https://a47media.com'
function JsonLd() {
  const graph = [
    {
      '@type': 'SoftwareApplication',
      name: 'A47 Creator Suite',
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web',
      description: `${STUDIO.intro} Every plan includes ${EVERY_PLAN_INCLUDES}`,
      publisher: { '@type': 'Organization', name: 'A47 Media', url: SITE },
      offers: PLANS.map((p) => ({
        '@type': 'Offer',
        name: p.name,
        price: String(p.price),
        priceCurrency: 'USD',
        url: `${SITE}/pricing`,
        ...(p.price > 0
          ? {
              // ENG-2257: monthly, and yearly at 2 months free.
              priceSpecification: [
                { '@type': 'UnitPriceSpecification', price: String(p.price), priceCurrency: 'USD', billingDuration: 'P1M', unitText: 'MONTH' },
                { '@type': 'UnitPriceSpecification', price: String(yearlyPrice(p)), priceCurrency: 'USD', billingDuration: 'P1Y', unitText: 'YEAR' },
              ],
            }
          : {}),
      })),
    },
    {
      '@type': 'Service',
      name: 'Mission Control',
      serviceType: 'Done-for-you content team',
      provider: { '@type': 'Organization', name: 'A47 Media', url: SITE },
      audience: { '@type': 'BusinessAudience', audienceType: MISSION_CONTROL.who },
      description: MISSION_CONTROL.priceLine,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'Pricing', item: `${SITE}/pricing` },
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
      // JSON.stringify output is safe here: every value is a constant from pricing-content.ts.
      dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c') }}
    />
  )
}

export default function PricingPage() {
  if (!isPricingPageEnabled()) notFound()
  return (
    <div className="pricing">
      <JsonLd />
      <PricingExplorer />
      <section className="sec">
        <div className="wrap faq">
          <h2>Pricing FAQs</h2>
          <div className="qa">
            {FAQ.map((f, i) => (
              <details key={f.q} name="pricing-faq" open={i === 0}>
                <summary>
                  <h3>{f.q}</h3>
                  <span className="tog" aria-hidden="true">+</span>
                </summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
