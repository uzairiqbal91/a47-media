'use client'

import { Layer } from '@/lib/figma/types'
import { cn } from '@/lib/utils'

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

          return (
            <div
              key={layer.id}
              className="space-y-2 transition-all duration-300"
              style={{ animationDelay: `${index * 50}ms` }}
            >
              <div className="flex items-center justify-between">
                <label className="block text-sm font-semibold text-foreground">
                  {layer.inputName || layer.name}
                </label>
                <div className="flex items-center gap-3 text-xs">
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
                    placeholder={`Enter ${layer.inputName || layer.name.toLowerCase()}...`}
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
                    placeholder={`Enter ${layer.inputName || layer.name.toLowerCase()}...`}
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
                    placeholder="Enter image URL..."
                    className="w-full px-4 py-3 border border rounded-xl text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  {value && (
                    <div className="relative aspect-video rounded-xl overflow-hidden bg-muted border border">
                      <img
                        src={value}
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
