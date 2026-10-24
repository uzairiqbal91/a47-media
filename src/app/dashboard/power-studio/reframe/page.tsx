import { notFound } from 'next/navigation'
import { PowerStudioReframeEntry } from '@/components/power-studio/PowerStudioReframeEntry'
import { PowerStudioPhoneGate } from '@/components/power-studio/PowerStudioPhoneGate'
import { reframeTemplateEnabled } from '@/lib/power-studio/reframe-graph'

export const metadata = {
  title: 'Reframe | Power Studio',
}

export default function PowerStudioReframePage() {
  if (!reframeTemplateEnabled()) notFound()
  return (
    <PowerStudioPhoneGate>
      <div className="flex h-full min-h-[36rem] flex-col">
        <PowerStudioReframeEntry />
      </div>
    </PowerStudioPhoneGate>
  )
}
