'use client'

import Link from 'next/link'
import { MoreVertical, Pencil, ImageIcon, Trash2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface TemplateCardProps {
  id: string
  name: string
  inputFieldCount: number
  previewUrl?: string | null
  dimensions?: string
  onDelete?: (id: string) => void
}

export function TemplateCard({ id, name, inputFieldCount, previewUrl, dimensions, onDelete }: TemplateCardProps) {
  return (
    <div className="bg-card rounded-xl border hover:shadow-md hover:border-foreground/20 transition-all duration-300 overflow-hidden">
      {/* Thumbnail */}
      <div className="w-full aspect-video bg-muted/50 border-b flex items-center justify-center overflow-hidden">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={name}
            className="w-full h-full object-contain"
            loading="lazy"
          />
        ) : (
          <svg className="w-12 h-12 text-muted-foreground/40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
          </svg>
        )}
      </div>

      {/* Info */}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground truncate">{name}</h3>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="p-1 rounded-md hover:bg-muted transition-colors shrink-0">
                <MoreVertical className="w-4 h-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem asChild>
                <Link href={`/dashboard/templates/${id}`} className="flex items-center gap-2 cursor-pointer">
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`/dashboard/templates/${id}/render`} className="flex items-center gap-2 cursor-pointer">
                  <ImageIcon className="w-3.5 h-3.5" />
                  Render
                </Link>
              </DropdownMenuItem>
              {onDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => onDelete(id)}
                    className="flex items-center gap-2 cursor-pointer text-destructive focus:text-destructive"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-2 mt-2">
          <span className="px-2 py-0.5 bg-primary/10 text-primary text-xs font-semibold rounded-full">
            {inputFieldCount} input{inputFieldCount !== 1 ? 's' : ''}
          </span>
          {dimensions && (
            <span className="px-2 py-0.5 bg-muted text-muted-foreground text-xs font-medium rounded-full">
              {dimensions}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
