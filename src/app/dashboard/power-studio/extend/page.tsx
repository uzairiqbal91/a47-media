import { PowerStudioExtendEntry } from '@/components/power-studio/PowerStudioExtend'

export const metadata = {
  title: 'Extend | Power Studio',
}

export default function PowerStudioExtendPage() {
  return (
    <div className="flex h-full min-h-[36rem] flex-col">
      <PowerStudioExtendEntry />
    </div>
  )
}
