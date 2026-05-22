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
  title: 'Contact: Book a pilot',
  description:
    'Book a pilot directly with our team, or email Ali. We respond inside 12 hours, every working day.',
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
              Book a pilot.
            </SectionHeading>
            <Prose size="lg" className="max-w-2xl">
              <p>
                If you run a newsroom, an OTT platform, or a financial
                publication, pick a time below. We respond inside 12 hours, every
                working day.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* PRIMARY — publisher pilot, with the booking inline */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.3fr] lg:gap-16">
            <div className="flex flex-col gap-6">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                For publishers
              </p>
              <h2 className="font-editorial-serif text-3xl leading-tight text-editorial-ink sm:text-4xl">
                A 30-minute pilot intro.
              </h2>
              <Prose>
                <p>
                  We come back inside 48 hours with three of your own stories,
                  verified, written in your voice, produced as video, podcast,
                  article, and carousel. The output is the pitch.
                </p>
              </Prose>
              <div>
                <PrimaryCTA size="lg">Book a pilot</PrimaryCTA>
              </div>
            </div>
            <div className="overflow-hidden rounded-sm border border-editorial-rule bg-white">
              <CalEmbed />
            </div>
          </div>
        </Container>
      </Section>

      {/* SECONDARY — investor / general */}
      <Section spacing="md" className="border-y border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-10">
            <div className="flex flex-col gap-2">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                Investors &amp; general
              </p>
              <p className="max-w-2xl font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                Investing in AI infrastructure, vertical SaaS, or media
                technology, or have something else to discuss? Email Ali directly.
              </p>
            </div>
            <ArrowLink href={`mailto:${ALI_EMAIL}`} className="shrink-0">
              Email {ALI_EMAIL}
            </ArrowLink>
          </div>
        </Container>
      </Section>

      {/* OFFICES */}
      <Section spacing="md">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">Dubai &amp; Kuala Lumpur.</SectionHeading>
            <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
              <div className="flex flex-col gap-3 border-t border-editorial-rule pt-5">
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
              <div className="flex flex-col gap-3 border-t border-editorial-rule pt-5">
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
