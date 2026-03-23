import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Terms of Service' }

export default function TermsOfServicePage() {
  return (
    <div className="flex items-center justify-center py-40">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold text-[#12122E]">
        Terms of Service
      </h1>
    </div>
  )
}
