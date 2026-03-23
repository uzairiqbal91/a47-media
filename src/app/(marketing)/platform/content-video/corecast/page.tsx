import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Corecast' }

export default function CorecastPage() {
  return (
    <div className="flex items-center justify-center py-40">
      <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold text-[#12122E]">
        Corecast
      </h1>
    </div>
  )
}
