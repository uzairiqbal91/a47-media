import { redirect } from 'next/navigation'
import { PowerStudioLanding } from '@/components/power-studio/PowerStudioLanding'
import { listPowerStudioProjects } from '@/lib/power-studio/list-projects'

export const metadata = {
  title: 'Power Studio | A47 Media Workbench',
}

export default async function PowerStudioPage() {
  const result = await listPowerStudioProjects()
  if (!result.ok) {
    if (result.status === 401) redirect('/auth/login')
    return (
      <div className="flex h-full min-h-[36rem] flex-col">
        <PowerStudioLanding />
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-[36rem] flex-col">
      <PowerStudioLanding initialProjects={result.projects} />
    </div>
  )
}
