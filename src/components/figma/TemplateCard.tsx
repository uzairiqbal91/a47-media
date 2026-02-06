'use client'

import Link from 'next/link'
import { cn } from '@/lib/utils/cn'

interface TemplateCardProps {
  id: string
  name: string
  inputFieldCount: number
  category?: string
}

export function TemplateCard({ id, name, inputFieldCount, category }: TemplateCardProps) {
  return (
    <Link href={`/dashboard/templates/${id}`}>
      <div className="bg-white rounded-xl border border-neutral-200 p-4 hover:shadow-md hover:border-neutral-300 transition-all duration-300 cursor-pointer card-lift">
        {/* Placeholder thumbnail */}
        <div className="w-full aspect-video bg-neutral-50 rounded-lg border border-neutral-100 flex items-center justify-center mb-4">
          <svg className="w-12 h-12 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
          </svg>
        </div>

        {/* Info */}
        <h3 className="text-sm font-semibold text-neutral-900 truncate mb-2">{name}</h3>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 bg-brand/10 text-brand text-xs font-semibold rounded-full">
            {inputFieldCount} input{inputFieldCount !== 1 ? 's' : ''}
          </span>
          {category && (
            <span className="px-2 py-0.5 bg-neutral-100 text-neutral-600 text-xs font-medium rounded-full">
              {category}
            </span>
          )}
        </div>
      </div>
    </Link>
  )
}
