import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How A47 Media collects, uses, and safeguards your information across our website and services.',
  alternates: { canonical: '/privacy-policy' },
}

export default function PrivacyPolicyPage() {
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Privacy Policy</h1>
        <p className="meta">Effective: March 2026</p>
      </header>

      <article className="legal">
        <section>
          <h2>Introduction</h2>
          <p>
            A47 Media (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) is
            committed to protecting your privacy. This Privacy Policy explains how
            we collect, use, disclose, and safeguard your information when you visit
            our website or use our services.
          </p>
        </section>

        <section>
          <h2>Information We Collect</h2>
          <p>We may collect information about you in several ways:</p>
          <ul>
            <li>Personal Data: name, email address, phone number.</li>
            <li>Usage Data: browser type, access times, pages viewed.</li>
            <li>Device Data: IP address, operating system, device type.</li>
          </ul>
        </section>

        <section>
          <h2>How We Use Your Information</h2>
          <p>We use the information we collect to:</p>
          <ul>
            <li>Provide and maintain our services.</li>
            <li>Communicate with you about our products.</li>
            <li>Send marketing and promotional content, with your consent.</li>
            <li>Analyze usage patterns to improve our platform.</li>
            <li>Comply with legal obligations.</li>
          </ul>
        </section>

        <section>
          <h2>Data Sharing</h2>
          <p>
            We do not sell your personal information. We may share your data with:
          </p>
          <ul>
            <li>Service providers who assist in our operations.</li>
            <li>Analytics partners.</li>
            <li>Authorities, as required by law.</li>
          </ul>
        </section>

        <section>
          <h2>Cookies</h2>
          <p>
            We use cookies and similar tracking technologies to track activity on
            our website and hold certain information. You can instruct your browser
            to refuse all cookies or to indicate when a cookie is being sent.
          </p>
        </section>

        <section>
          <h2>Data Security</h2>
          <p>
            We implement appropriate technical and organizational security measures
            to protect your personal information. However, no method of transmission
            over the Internet is 100% secure.
          </p>
        </section>

        <section>
          <h2>Your Rights</h2>
          <p>Depending on your location, you may have the right to:</p>
          <ul>
            <li>Access your personal data.</li>
            <li>Correct inaccurate data.</li>
            <li>Request deletion of your data.</li>
            <li>Object to processing.</li>
            <li>Request data portability.</li>
          </ul>
        </section>

        <section>
          <h2>Contact Us</h2>
          <p>
            If you have questions about this Privacy Policy, please contact us at{' '}
            <a className="inline" href="mailto:ali@a47.ae">ali@a47.ae</a>.
          </p>
        </section>
      </article>
    </div>
  )
}
