import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

export const metadata: Metadata = { title: 'About Us' }

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-[#FAFAFC]">
      {/* Section 1: Header */}
      <section className="px-6 pt-24 pb-16 md:pt-32 md:pb-20">
        <div className="mx-auto max-w-[1200px] text-center">
          <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[64px]">
            About A47 Media
          </h1>
          <p className="mx-auto mt-4 max-w-[640px] font-['Montserrat',sans-serif] text-[14px] font-medium text-[#4E5068] md:text-[16px]">
            We build AI-powered content engines for Middle East enterprises.
          </p>
        </div>
      </section>

      {/* Section 2: Our Mission */}
      <section className="px-6 py-16 md:py-24">
        <div className="mx-auto grid max-w-[1200px] gap-12 md:grid-cols-2 md:items-center">
          {/* Left: Mission text */}
          <div>
            <h2 className="border-l-4 border-[#FF3C51] pl-4 font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-tight text-[#12122E] md:text-[40px]">
              Our Mission
            </h2>
            <p className="mt-6 font-['Montserrat',sans-serif] text-[14px] font-medium leading-relaxed text-[#4E5068] md:text-[16px]">
              A47 Media is an AI-powered content engine and agency designed
              specifically for Middle East enterprises. We help businesses
              transform their content operations from manual workflows to
              intelligent, automated systems that scale.
            </p>
          </div>

          {/* Right: Brand card */}
          <div className="flex items-center justify-center">
            <div className="flex h-[240px] w-full max-w-[400px] items-center justify-center rounded-lg bg-[#F5F6FC] md:h-[280px]">
              <span className="select-none">
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[56px] font-bold italic text-[#FF3C51] md:text-[72px]">
                  A47
                </span>
                <span className="ml-2 font-['Montserrat',sans-serif] text-[32px] font-semibold text-[#12122E] md:text-[40px]">
                  Media
                </span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: What We Do */}
      <section className="px-6 py-16 md:py-24">
        <div className="mx-auto max-w-[1200px]">
          <div className="text-center">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[64px]">
              What We Do
            </h2>
            <p className="mx-auto mt-4 max-w-[720px] whitespace-pre-line font-['Montserrat',sans-serif] text-[14px] font-medium text-[#4E5068] md:text-[16px]">
              {`Our platform combines four core AI agents\nCorecast, Imprint, Canvas, and Resonance to automate the entire content lifecycle`}
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              'Monitor thousands of sources and surface relevant content',
              'Learn and maintain your brand voice and guidelines',
              'Generate content in every format from a single input',
              'Distribute content across all channels automatically',
            ].map((text, i) => (
              <div
                key={i}
                className="rounded-[10px] border border-[#EAEBF2] bg-white p-6"
              >
                <p className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#4E5068]">
                  {text}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 4: Team */}
      <section className="px-6 py-16 md:py-24">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-center gap-16 sm:flex-row">
          {/* Member 1 */}
          <div className="flex flex-col items-center text-center">
            <div className="h-[200px] w-[200px] rounded-full bg-[#EAEBF2]" />
            <h3 className="mt-6 font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
              Shahab
            </h3>
            <p className="mt-1 font-['Montserrat',sans-serif] text-[16px] font-medium text-[#4E5068]">
              Co-founder
            </p>
          </div>

          {/* Member 2 */}
          <div className="flex flex-col items-center text-center">
            <div className="h-[200px] w-[200px] rounded-full bg-[#EAEBF2]" />
            <h3 className="mt-6 font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
              Ali Rizvi
            </h3>
            <p className="mt-1 font-['Montserrat',sans-serif] text-[16px] font-medium text-[#4E5068]">
              Co-founder
            </p>
          </div>
        </div>
      </section>

      {/* Section 5: Built for the Middle East */}
      <section className="px-6 py-16 md:py-24">
        <div className="mx-auto grid max-w-[1200px] gap-12 md:grid-cols-2 md:items-center">
          {/* Left: Image placeholder */}
          <div className="h-[300px] w-full rounded-[10px] bg-[#EAEBF2] md:h-[400px]" />

          {/* Right: Text */}
          <div>
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[64px]">
              Built for the Middle East
            </h2>
            <p className="mt-6 font-['Montserrat',sans-serif] text-[14px] font-medium leading-relaxed text-[#4E5068] md:text-[16px]">
              We understand the unique challenges of content operations in the
              Middle East. From multilingual requirements to regional market
              nuances. Our platform is designed to handle the complexity of
              serving diverse audiences while maintaining brand consistency
              across markets.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
