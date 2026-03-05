'use client'

import dynamic from 'next/dynamic'
import { Loader2 } from 'lucide-react'

const KonvaCanvas = dynamic(
  () => import('./KonvaCanvas').then(mod => ({ default: mod.KonvaCanvas })),
  {
    ssr: false,
    loading: () => (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin mr-2" />
        Loading canvas...
      </div>
    ),
  }
)

export { KonvaCanvas }
