import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Social Branding' }

export default function SocialBrandingPage() {
  return (
    <div className="flex items-center justify-center py-40">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold text-[#12122E]">
        Social Branding
      </h1>
    </div>
  )
}
