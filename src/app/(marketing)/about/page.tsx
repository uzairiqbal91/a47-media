import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'About Us' }

export default function AboutPage() {
  return (
    <div className="flex items-center justify-center py-40">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold text-[#12122E]">
        About A47 Media
      </h1>
    </div>
  )
}
