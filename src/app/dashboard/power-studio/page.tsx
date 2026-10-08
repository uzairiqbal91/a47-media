import { redirect } from 'next/navigation'
import { PowerStudioLanding } from '@/components/power-studio/PowerStudioLanding'
import { PowerStudioPhoneGate } from '@/components/power-studio/PowerStudioPhoneGate'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { listPowerStudioProjects } from '@/lib/power-studio/list-projects'

export const metadata = {
  title: 'Power Studio | A47 Media Workbench',
}

export default async function PowerStudioPage() {
  const result = await listPowerStudioProjects()
  const newDirection = isCreatorNewDirectionEnabled()
  if (!result.ok) {
    if (result.status === 401) redirect('/auth/login')
    return (
      <PowerStudioPhoneGate>
        <div className="flex h-full min-h-[36rem] flex-col">
          <PowerStudioLanding newDirection={newDirection} />
        </div>
      </PowerStudioPhoneGate>
    )
  }
  return (
    <PowerStudioPhoneGate>
      <div className="flex h-full min-h-[36rem] flex-col">
        <PowerStudioLanding initialProjects={result.projects} newDirection={newDirection} />
      </div>
    </PowerStudioPhoneGate>
  )
}
