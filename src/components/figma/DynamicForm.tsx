'use client'

import { Layer } from '@/lib/figma/types'
import { cn } from '@/lib/utils'
import { Type, ImageIcon } from 'lucide-react'

interface DynamicFormProps {
  layers: Layer[]
  values: Record<string, string>
  onChange: (layerId: string, value: string) => void
}

export function DynamicForm({ layers, values, onChange }: DynamicFormProps) {
  const inputLayers = layers.filter(l => l.requiresInput)

  const getCharacterCount = (value: string) => value.length
  const getWordCount = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold text-foreground">Fill in your content</h2>

      <div className="space-y-5">
        {inputLayers.map((layer, index) => {
          const value = values[layer.id] || ''
          const charCount = getCharacterCount(value)
          const wordCount = getWordCount(value)

          const isOverCharLimit = layer.maxCharacters && charCount > layer.maxCharacters
          const isOverWordLimit = layer.maxWords && wordCount > layer.maxWords
          const isUnderWordLimit = layer.minWords && wordCount < layer.minWords

          const variableName = layer.inputName || layer.id
          const displayLabel = layer.name || variableName

          return (
            <div
              key={layer.id}
              className="space-y-2 transition-all duration-300"
              style={{ animationDelay: `${index * 50}ms` }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {layer.type === 'text' ? (
                    <Type className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  ) : layer.type === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  ) : null}
                  <label className="block text-sm font-semibold text-foreground truncate">
                    {displayLabel}
                  </label>
                  <code className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-mono shrink-0">
                    {`{{${variableName}}}`}
                  </code>
                </div>
                <div className="flex items-center gap-3 text-xs shrink-0">
                  {layer.type === 'text' && (
                    <>
                      {layer.maxCharacters && (
                        <span className={isOverCharLimit ? 'text-red-500 font-semibold' : 'text-muted-foreground'}>
                          {charCount} / {layer.maxCharacters} chars
                        </span>
                      )}
                      {(layer.minWords || layer.maxWords) && (
                        <span className={cn(
                          isOverWordLimit || isUnderWordLimit ? 'text-red-500 font-semibold' : 'text-muted-foreground'
                        )}>
                          {wordCount} / {layer.minWords && `${layer.minWords}-`}{layer.maxWords} words
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {layer.type === 'text' ? (
                layer.maxCharacters && layer.maxCharacters > 100 ? (
                  <textarea
                    value={value}
                    onChange={(e) => onChange(layer.id, e.target.value)}
                    placeholder={`Enter ${displayLabel.toLowerCase()}...`}
                    className={cn(
                      'w-full px-4 py-3 border rounded-xl text-foreground placeholder:text-muted-foreground/60 resize-none focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent',
                      isOverCharLimit || isOverWordLimit ? 'border-red-400' : 'border'
                    )}
                    rows={3}
                  />
                ) : (
                  <input
                    value={value}
                    onChange={(e) => onChange(layer.id, e.target.value)}
                    placeholder={`Enter ${displayLabel.toLowerCase()}...`}
                    className={cn(
                      'w-full px-4 py-3 border rounded-xl text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent',
                      isOverCharLimit || isOverWordLimit ? 'border-red-400' : 'border'
                    )}
                  />
                )
              ) : layer.type === 'image' ? (
                <div className="space-y-3">
                  <input
                    value={value}
                    onChange={(e) => onChange(layer.id, e.target.value)}
                    placeholder="Paste an image URL..."
                    className="w-full px-4 py-3 border rounded-xl text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  {value && (
                    <div className="relative aspect-video rounded-xl overflow-hidden bg-muted border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={value.startsWith('data:') || value.startsWith('blob:') ? value : `/api/figma/image-proxy?url=${encodeURIComponent(value)}`}
                        alt={layer.name}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none'
                        }}
                      />
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
