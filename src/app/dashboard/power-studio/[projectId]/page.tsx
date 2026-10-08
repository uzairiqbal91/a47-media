import { PowerStudioPhoneGate } from '@/components/power-studio/PowerStudioPhoneGate'
import { PowerStudioWorkspace } from '@/components/power-studio/PowerStudioWorkspace'

export const metadata = {
  title: 'Power Studio project | A47 Media Workbench',
}

export default async function PowerStudioProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return (
    <PowerStudioPhoneGate>
      <div className="flex h-full min-h-[36rem] flex-col lg:min-h-0 lg:overflow-hidden">
        <PowerStudioWorkspace projectId={projectId} />
      </div>
    </PowerStudioPhoneGate>
  )
}
