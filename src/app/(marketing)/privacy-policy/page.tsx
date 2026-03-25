import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Privacy Policy' }

export default function PrivacyPolicyPage() {
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-8 md:px-12 lg:px-24 py-20 leading-relaxed">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] md:text-[64px] font-bold text-center text-marketing-navy leading-tight">
        Privacy Policy
      </h1>
      <p className="font-['Montserrat',sans-serif] text-[14px] font-medium text-center text-[#65677C] mt-4">
        Effective: March 2026
      </p>

      {/* Introduction */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Introduction
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        A47 Media (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you visit our website or use our services.
      </p>

      {/* Information We Collect */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Information We Collect
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        We may collect information about you in a variety of ways including: Personal Data (name, email address, phone number), Usage Data (browser type, access times, pages viewed), and Device Data (IP address, operating system, device type).
      </p>

      {/* How We Use Your Information */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        How We Use Your Information
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        We use the information we collect to: provide and maintain our services, communicate with you about our products, send marketing and promotional content (with your consent), analyze usage patterns to improve our platform, and comply with legal obligations.
      </p>

      {/* Data Sharing */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Data Sharing
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        We do not sell your personal information. We may share your data with: service providers who assist in our operations, analytics partners, and as required by law.
      </p>

      {/* Cookies */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Cookies
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        We use cookies and similar tracking technologies to track activity on our website and hold certain information. You can instruct your browser to refuse all cookies or to indicate when a cookie is being sent.
      </p>

      {/* Data Security */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Data Security
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        We implement appropriate technical and organizational security measures to protect your personal information. However, no method of transmission over the Internet is 100% secure.
      </p>

      {/* Your Rights */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Your Rights
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        Depending on your location, you may have the right to: access your personal data, correct inaccurate data, request deletion of your data, object to processing, and data portability.
      </p>

      {/* Contact Us */}
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-marketing-navy mt-10 mb-4">
        Contact Us
      </h2>
      <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-text-secondary leading-[28px]">
        If you have questions about this Privacy Policy, please contact us at{' '}
        <Link
          href="mailto:ali@a47.ae"
          className="text-marketing-red underline hover:opacity-80 transition-opacity"
        >
          ali@a47.ae
        </Link>
        .
      </p>
    </div>
  )
}
