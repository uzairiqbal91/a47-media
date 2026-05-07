import type { Metadata } from 'next'
import {
  Container,
  Section,
  SectionHeading,
  Prose,
  PrimaryCTA,
  ArrowLink,
  ALI_EMAIL,
} from '@/components/marketing/editorial'
import { CalEmbed } from '@/components/marketing/CalEmbed'

export const metadata: Metadata = {
  title: 'Contact — Two ways to start',
  description:
    'Book a paid pilot directly with our team, or email Ali. We respond inside 12 hours, every working day.',
  alternates: { canonical: '/contact' },
}

export default function ContactPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Contact" as="h1">
              Two ways to start.
            </SectionHeading>
            <Prose size="lg" className="max-w-2xl">
              <p>
                Pick the one that fits. We respond inside 12 hours, every
                working day.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — TWO COLUMNS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule lg:grid-cols-2">
            <div className="flex flex-col gap-6 bg-editorial-bg p-8 sm:p-12">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                Option 1
              </p>
              <h2 className="font-editorial-serif text-3xl leading-tight text-editorial-ink">
                Book a paid pilot
              </h2>
              <Prose>
                <p>
                  If you run a newsroom, OTT platform, or financial publication
                  and want to see A47 in production, book directly with our
                  team.
                </p>
              </Prose>
              <div>
                <PrimaryCTA size="lg">Book a 30-min pilot intro</PrimaryCTA>
              </div>
            </div>
            <div className="flex flex-col gap-6 bg-editorial-bg p-8 sm:p-12">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                Option 2
              </p>
              <h2 className="font-editorial-serif text-3xl leading-tight text-editorial-ink">
                Investor &amp; general inquiries
              </h2>
              <Prose>
                <p>
                  If you invest in AI infrastructure, vertical SaaS, or media
                  technology — or you have anything else to discuss — email Ali
                  directly.
                </p>
              </Prose>
              <ArrowLink href={`mailto:${ALI_EMAIL}`}>Email {ALI_EMAIL}</ArrowLink>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — INLINE CAL EMBED */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Schedule directly" as="h2">
              Pick a time that works.
            </SectionHeading>
            <div className="overflow-hidden rounded-sm border border-editorial-rule bg-white">
              <CalEmbed />
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — OFFICES */}
      <Section spacing="md">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Where we are" as="h2">
              Dubai &amp; Kuala Lumpur.
            </SectionHeading>
            <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
              <div className="flex flex-col gap-3 border-t-2 border-editorial-ink pt-5">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                  Headquarters
                </p>
                <p className="font-editorial-serif text-xl leading-snug text-editorial-ink">
                  A47 Media Inc.
                  <br />
                  Building 3, Dubai Media City
                  <br />
                  Dubai, United Arab Emirates
                </p>
              </div>
              <div className="flex flex-col gap-3 border-t-2 border-editorial-ink pt-5">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                  Engineering
                </p>
                <p className="font-editorial-serif text-xl leading-snug text-editorial-ink">
                  Level 8, Bangunan AICB
                  <br />
                  10 Jalan Dato Onn
                  <br />
                  Kuala Lumpur 50480, Malaysia
                </p>
              </div>
            </div>
            <p className="font-editorial-sans text-sm text-editorial-muted">
              General contact:{' '}
              <a
                href={`mailto:${ALI_EMAIL}`}
                className="text-editorial-ink underline underline-offset-4 decoration-editorial-rule hover:decoration-editorial-rust"
              >
                {ALI_EMAIL}
              </a>
            </p>
          </div>
        </Container>
      </Section>
    </>
  )
}
