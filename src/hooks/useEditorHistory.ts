'use client'

import { useReducer, useCallback, useRef, useEffect } from 'react'
import type { Layer } from '@/lib/figma/types'
import { saveTemplateOverrides } from '@/lib/figma/template-storage'

const MAX_HISTORY = 50

interface HistoryState {
  past: Layer[][]
  present: Layer[]
  future: Layer[][]
}

type HistoryAction =
  | { type: 'SET_LAYERS'; layers: Layer[] }
  | { type: 'UPDATE_LAYER'; layerId: string; updates: Partial<Layer> }
  | { type: 'REORDER_LAYERS'; layers: Layer[] }
  | { type: 'UNDO' }
  | { type: 'REDO' }

function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'SET_LAYERS':
      return {
        past: [],
        present: action.layers,
        future: [],
      }

    case 'UPDATE_LAYER': {
      const newPresent = state.present.map(l =>
        l.id === action.layerId ? { ...l, ...action.updates } : l
      )
      return {
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.present],
        present: newPresent,
        future: [],
      }
    }

    case 'REORDER_LAYERS':
      return {
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.present],
        present: action.layers,
        future: [],
      }

    case 'UNDO': {
      if (state.past.length === 0) return state
      const previous = state.past[state.past.length - 1]
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
      }
    }

    case 'REDO': {
      if (state.future.length === 0) return state
      const next = state.future[0]
      return {
        past: [...state.past, state.present],
        present: next,
        future: state.future.slice(1),
      }
    }

    default:
      return state
  }
}

export function useEditorHistory(templateId: string, templateName: string) {
  const [state, dispatch] = useReducer(historyReducer, {
    past: [],
    present: [],
    future: [],
  })

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Debounced localStorage save
  useEffect(() => {
    if (state.present.length === 0) return

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTemplateOverrides(templateId, { layers: state.present, name: templateName })
    }, 300)

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [state.present, templateId, templateName])

  const setLayers = useCallback((layers: Layer[]) => {
    dispatch({ type: 'SET_LAYERS', layers })
  }, [])

  const updateLayer = useCallback((layerId: string, updates: Partial<Layer>) => {
    dispatch({ type: 'UPDATE_LAYER', layerId, updates })
  }, [])

  const reorderLayers = useCallback((layers: Layer[]) => {
    dispatch({ type: 'REORDER_LAYERS', layers })
  }, [])

  const undo = useCallback(() => {
    dispatch({ type: 'UNDO' })
  }, [])

  const redo = useCallback(() => {
    dispatch({ type: 'REDO' })
  }, [])

  return {
    layers: state.present,
    updateLayer,
    reorderLayers,
    setLayers,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  }
}
