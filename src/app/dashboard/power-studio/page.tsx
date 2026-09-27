import { CreationModeNav } from '@/components/creation/CreationModeNav'
import { PowerStudioLanding } from '@/components/power-studio/PowerStudioLanding'

export const metadata = {
  title: 'Power Studio | A47 Media Workbench',
}

export default function PowerStudioPage() {
  return (
    <div className="flex h-full min-h-[36rem] flex-col">
      <CreationModeNav />
      <PowerStudioLanding />
    </div>
  )
}
