import type { Metadata } from 'next'
import Link from 'next/link'
import { Container, Section } from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How A47 Media collects, uses, and safeguards your information across our website and services.',
  alternates: { canonical: '/privacy-policy' },
}

const H2 = 'font-editorial-serif text-2xl font-medium text-editorial-ink mt-10 mb-4'
const P = 'font-editorial-sans text-base leading-relaxed text-editorial-ink/80'
const UL = 'mt-3 flex flex-col gap-2 font-editorial-sans text-base leading-relaxed text-editorial-ink/80'
const LI = 'flex gap-3 before:mt-2.5 before:h-1 before:w-1 before:shrink-0 before:rounded-full before:bg-editorial-rust'

export default function PrivacyPolicyPage() {
  return (
    <Section spacing="lg">
      <Container size="narrow">
        <h1 className="text-center font-editorial-serif text-[40px] font-medium leading-tight text-editorial-ink md:text-[64px]">
          Privacy Policy
        </h1>
        <p className="mt-4 text-center font-editorial-sans text-sm text-editorial-muted">
          Effective: March 2026
        </p>

        <h2 className={H2}>Introduction</h2>
        <p className={P}>
          A47 Media (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) is
          committed to protecting your privacy. This Privacy Policy explains how
          we collect, use, disclose, and safeguard your information when you visit
          our website or use our services.
        </p>

        <h2 className={H2}>Information We Collect</h2>
        <p className={P}>We may collect information about you in several ways:</p>
        <ul className={UL}>
          <li className={LI}>Personal Data: name, email address, phone number.</li>
          <li className={LI}>Usage Data: browser type, access times, pages viewed.</li>
          <li className={LI}>Device Data: IP address, operating system, device type.</li>
        </ul>

        <h2 className={H2}>How We Use Your Information</h2>
        <p className={P}>We use the information we collect to:</p>
        <ul className={UL}>
          <li className={LI}>Provide and maintain our services.</li>
          <li className={LI}>Communicate with you about our products.</li>
          <li className={LI}>Send marketing and promotional content, with your consent.</li>
          <li className={LI}>Analyze usage patterns to improve our platform.</li>
          <li className={LI}>Comply with legal obligations.</li>
        </ul>

        <h2 className={H2}>Data Sharing</h2>
        <p className={P}>
          We do not sell your personal information. We may share your data with:
        </p>
        <ul className={UL}>
          <li className={LI}>Service providers who assist in our operations.</li>
          <li className={LI}>Analytics partners.</li>
          <li className={LI}>Authorities, as required by law.</li>
        </ul>

        <h2 className={H2}>Cookies</h2>
        <p className={P}>
          We use cookies and similar tracking technologies to track activity on
          our website and hold certain information. You can instruct your browser
          to refuse all cookies or to indicate when a cookie is being sent.
        </p>

        <h2 className={H2}>Data Security</h2>
        <p className={P}>
          We implement appropriate technical and organizational security measures
          to protect your personal information. However, no method of transmission
          over the Internet is 100% secure.
        </p>

        <h2 className={H2}>Your Rights</h2>
        <p className={P}>Depending on your location, you may have the right to:</p>
        <ul className={UL}>
          <li className={LI}>Access your personal data.</li>
          <li className={LI}>Correct inaccurate data.</li>
          <li className={LI}>Request deletion of your data.</li>
          <li className={LI}>Object to processing.</li>
          <li className={LI}>Request data portability.</li>
        </ul>

        <h2 className={H2}>Contact Us</h2>
        <p className={P}>
          If you have questions about this Privacy Policy, please contact us at{' '}
          <Link
            href="mailto:ali@a47.ae"
            className="text-editorial-rust underline underline-offset-2 hover:opacity-80"
          >
            ali@a47.ae
          </Link>
          .
        </p>
      </Container>
    </Section>
  )
}
