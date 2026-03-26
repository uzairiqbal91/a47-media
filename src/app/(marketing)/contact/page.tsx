import type { Metadata } from 'next'
import { CalEmbed } from '@/components/marketing/CalEmbed'

export const metadata: Metadata = { title: 'Contact Us' }

export default function ContactPage() {
  return (
    <main>
      {/* Section 1: Header */}
      <section className="bg-marketing-surface py-[40px] px-6 md:py-[80px]">
        <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] md:text-[64px] font-bold text-center text-marketing-navy">
          Contact Us
        </h1>
        <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-center text-marketing-text-secondary max-w-2xl mx-auto mt-4">
          A47 handles executive thought leadership, external communications, PR
          content, and social media management — automatically, on-brand, at
          scale.
        </p>
      </section>

      {/* Section 2: Cal.com Embed */}
      <section className="px-4 md:px-6 py-20">
        <div className="bg-white rounded-[10px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] max-w-5xl mx-auto -mt-8 relative z-10 p-4 md:p-8">
          <CalEmbed />
        </div>
      </section>
    </main>
  )
}
