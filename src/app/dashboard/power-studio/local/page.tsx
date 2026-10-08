import { CreationModeNav } from '@/components/creation/CreationModeNav'
import { PowerStudioPhoneGate } from '@/components/power-studio/PowerStudioPhoneGate'
import { PowerStudioWorkspace } from '@/components/power-studio/PowerStudioWorkspace'

export const metadata = {
  title: 'Power Studio (local) | A47 Media Workbench',
}

export default async function PowerStudioLocalPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>
}) {
  const { template } = await searchParams
  return (
    <PowerStudioPhoneGate>
      <div className="flex h-full min-h-[36rem] flex-col lg:min-h-0 lg:overflow-hidden">
        <CreationModeNav />
        <PowerStudioWorkspace seedTemplate={template === 'ugc_ad' ? 'ugc_ad' : null} />
      </div>
    </PowerStudioPhoneGate>
  )
}
