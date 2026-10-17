'use client'

import { WorldReachMap, type GeoMarker } from '@/components/marketing/editorial/WorldReachMap'

export function Map({ markers, className }: { markers: readonly GeoMarker[]; className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      <WorldReachMap
        hubs={[]}
        customers={markers}
        showLegend={false}
        variant="compact"
        className="mx-auto w-full max-w-[282px]"
      />
    </div>
  )
}

export default Map
