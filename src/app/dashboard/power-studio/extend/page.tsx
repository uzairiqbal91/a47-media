import { PowerStudioExtendEntry } from '@/components/power-studio/PowerStudioExtend'
import { PowerStudioPhoneGate } from '@/components/power-studio/PowerStudioPhoneGate'

export const metadata = {
  title: 'Extend | Power Studio',
}

export default function PowerStudioExtendPage() {
  return (
    <PowerStudioPhoneGate>
      <div className="flex h-full min-h-[36rem] flex-col">
        <PowerStudioExtendEntry />
      </div>
    </PowerStudioPhoneGate>
  )
}
