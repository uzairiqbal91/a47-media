'use client'

import { useEffect } from 'react'
import type { Layer } from '@/lib/figma/types'

interface KeyboardActions {
  undo: () => void
  redo: () => void
  save: () => void
  zoomIn: () => void
  zoomOut: () => void
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  updateLayer: (id: string, updates: Partial<Layer>) => void
  layers: Layer[]
}

export function useEditorKeyboard({
  undo,
  redo,
  save,
  zoomIn,
  zoomOut,
  selectedLayerId,
  onSelectLayer,
  updateLayer,
  layers,
}: KeyboardActions) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when typing in inputs
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
        // Only intercept Ctrl+S in inputs
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
          e.preventDefault()
          save()
        }
        return
      }

      const isMod = e.ctrlKey || e.metaKey

      // Ctrl+Z / Ctrl+Shift+Z
      if (isMod && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
        return
      }
      if (isMod && e.key === 'z' && e.shiftKey) {
        e.preventDefault()
        redo()
        return
      }

      // Ctrl+S
      if (isMod && e.key === 's') {
        e.preventDefault()
        save()
        return
      }

      // Escape → deselect
      if (e.key === 'Escape') {
        onSelectLayer(null)
        return
      }

      // Delete → toggle visibility
      if (e.key === 'Delete' && selectedLayerId) {
        const layer = layers.find(l => l.id === selectedLayerId)
        if (layer) {
          updateLayer(selectedLayerId, { visible: layer.visible === false ? true : false })
        }
        return
      }

      // +/- → zoom
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        zoomIn()
        return
      }
      if (e.key === '-') {
        e.preventDefault()
        zoomOut()
        return
      }

      // Arrow keys → nudge
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && selectedLayerId) {
        e.preventDefault()
        const layer = layers.find(l => l.id === selectedLayerId)
        if (!layer || layer.locked) return

        const step = e.shiftKey ? 10 : 1
        const updates: Partial<Layer> = {}

        switch (e.key) {
          case 'ArrowUp': updates.y = layer.y - step; break
          case 'ArrowDown': updates.y = layer.y + step; break
          case 'ArrowLeft': updates.x = layer.x - step; break
          case 'ArrowRight': updates.x = layer.x + step; break
        }

        updateLayer(selectedLayerId, updates)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [undo, redo, save, zoomIn, zoomOut, selectedLayerId, onSelectLayer, updateLayer, layers])
}
