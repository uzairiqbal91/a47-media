import { CreationModeNav } from '@/components/creation/CreationModeNav'
import { PowerStudioWorkspace } from '@/components/power-studio/PowerStudioWorkspace'

export const metadata = {
  title: 'Power Studio | A47 Media Workbench',
}

export default function PowerStudioPage() {
  return (
    <div className="flex h-full min-h-[36rem] flex-col">
      <CreationModeNav />
      <PowerStudioWorkspace />
    </div>
  )
}
