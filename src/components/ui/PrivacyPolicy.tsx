'use client'

import Link from 'next/link'

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-gray-50 font-sans text-gray-900">
      {/* Navbar */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-white/90 backdrop-blur-md shadow-sm py-3">
        <div className="container mx-auto px-4 md:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-10 h-10 bg-[#FF3C51] rounded flex items-center justify-center text-white">
              <span className="font-bold text-lg">A47</span>
            </div>
            <span className="font-bold text-xl tracking-tight hidden sm:block">
              Media Workbench
            </span>
          </Link>
          <div className="flex items-center gap-6 text-sm font-semibold text-gray-500">
            <Link href="/privacy-policy" className="text-[#FF3C51]">
              Privacy Policy
            </Link>
            <Link href="/terms-of-service" className="hover:text-[#FF3C51] transition-colors">
              Terms of Service
            </Link>
            <Link href="/auth/sign-up" className="hover:text-[#FF3C51] transition-colors">
              Sign In
            </Link>
          </div>
        </div>
      </nav>

      {/* Content */}
      <main className="pt-32 pb-24 px-4">
        <div className="container mx-auto max-w-3xl">
          {/* Header */}
          <div className="mb-12">
            <p className="text-sm font-bold text-[#FF3C51] uppercase tracking-widest mb-3">
              Legal
            </p>
            <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-4">
              Privacy Policy
            </h1>
            <p className="text-gray-500 text-sm">
              Last updated: March 13, 2026
            </p>
          </div>

          {/* Sections */}
          <div className="space-y-10 text-gray-700 leading-relaxed">
            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">1. Information We Collect</h2>
              <p>
                When you use A47 Media Workbench, we collect information you provide directly to us,
                such as your name, email address, and content preferences when you create an account.
                We also collect information about how you use the service, including your content
                creation activity, lens configurations, and pipeline usage.
              </p>
              <p className="mt-3">
                We automatically collect certain technical information when you visit our platform,
                including your IP address, browser type, operating system, referring URLs, and
                device identifiers. This helps us maintain, improve, and secure our services.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">2. How We Use Your Information</h2>
              <p>We use the information we collect to:</p>
              <ul className="mt-3 space-y-2 list-none pl-0">
                {[
                  'Provide, operate, and improve the A47 Media Workbench platform',
                  'Personalize your experience and deliver content tailored to your brand voice',
                  'Process transactions and send related communications',
                  'Send technical notices, updates, and security alerts',
                  'Respond to your comments, questions, and customer service requests',
                  'Monitor and analyze usage patterns to improve our services',
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FF3C51] flex-shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">3. Sharing of Information</h2>
              <p>
                We do not sell, rent, or share your personal information with third parties for
                their marketing purposes. We may share your information with trusted service
                providers who assist us in operating our platform, subject to strict confidentiality
                obligations.
              </p>
              <p className="mt-3">
                We may disclose your information if required by law, to protect our rights, or in
                connection with a merger, acquisition, or sale of all or a portion of our assets.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">4. Data Retention</h2>
              <p>
                We retain your personal information for as long as your account is active or as
                needed to provide services. You may request deletion of your data at any time by
                contacting us. Upon account closure, we will delete your personal data within 30
                days, except where retention is required by law.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">5. Security</h2>
              <p>
                We take reasonable measures to help protect your personal information from loss,
                theft, misuse, unauthorized access, disclosure, alteration, and destruction. All
                data is encrypted in transit using TLS and at rest using AES-256 encryption.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">6. Your Rights</h2>
              <p>
                Depending on your location, you may have certain rights regarding your personal
                information, including the right to access, correct, or delete your data, and the
                right to object to or restrict certain processing. To exercise these rights, please
                contact us at{' '}
                <a
                  href="mailto:andre@a47.ae"
                  className="text-[#FF3C51] hover:underline"
                >
                  andre@a47.ae
                </a>{' '}
                or{' '}
                <a
                  href="mailto:ali@a47.ae"
                  className="text-[#FF3C51] hover:underline"
                >
                  ali@a47.ae
                </a>
                .
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">7. Cookies</h2>
              <p>
                We use cookies and similar tracking technologies to collect information about your
                browsing activities. You can instruct your browser to refuse all cookies or to
                indicate when a cookie is being sent. However, some features of our service may not
                function properly without cookies.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">8. Changes to This Policy</h2>
              <p>
                We may update this Privacy Policy from time to time. If we make material changes,
                we will notify you by email or through the platform prior to the change becoming
                effective. Your continued use of the service after the effective date constitutes
                your acceptance of the updated policy.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">9. Contact Us</h2>
              <p>
                If you have any questions about this Privacy Policy, please contact us at{' '}
                <a
                  href="mailto:andre@a47.ae"
                  className="text-[#FF3C51] hover:underline"
                >
                  andre@a47.ae
                </a>{' '}
                or{' '}
                <a
                  href="mailto:ali@a47.ae"
                  className="text-[#FF3C51] hover:underline"
                >
                  ali@a47.ae
                </a>{' '}
                or write to us at A47, Dubai, United Arab Emirates.
              </p>
            </section>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="py-8 bg-black text-gray-500 text-xs">
        <div className="container mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#FF3C51] rounded flex items-center justify-center text-white text-[10px]">
              <span className="font-bold">A47</span>
            </div>
            <span className="font-bold text-white">Media Workbench</span>
          </div>
          <div className="flex items-center gap-6">
            <Link href="/privacy-policy" className="hover:text-white transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms-of-service" className="hover:text-white transition-colors">
              Terms of Service
            </Link>
          </div>
          <p>&copy; 2026 A47 Media Workbench. All rights reserved.</p>
        </div>
      </footer>
    </div>
  )
}