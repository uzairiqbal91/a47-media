'use client'

import { useReducer, useCallback, useRef, useEffect } from 'react'
import type { Layer, FormatOverrides } from '@/lib/figma/types'
import { saveTemplateOverrides } from '@/lib/figma/template-storage'

const MAX_HISTORY = 50

interface HistoryState {
  past: { layers: Layer[]; formatOverrides: FormatOverrides }[]
  present: { layers: Layer[]; formatOverrides: FormatOverrides }
  future: { layers: Layer[]; formatOverrides: FormatOverrides }[]
}

type HistoryAction =
  | { type: 'SET_LAYERS'; layers: Layer[]; formatOverrides?: FormatOverrides }
  | { type: 'UPDATE_LAYER'; layerId: string; updates: Partial<Layer> }
  | { type: 'UPDATE_LAYER_FORMAT'; layerId: string; updates: Partial<Layer>; formatLabel: string }
  | { type: 'RESET_FORMAT_OVERRIDE'; layerId: string; formatLabel: string }
  | { type: 'REORDER_LAYERS'; layers: Layer[] }
  | { type: 'UNDO' }
  | { type: 'REDO' }

function pushHistory(state: HistoryState): { layers: Layer[]; formatOverrides: FormatOverrides }[] {
  return [...state.past.slice(-(MAX_HISTORY - 1)), state.present]
}

function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'SET_LAYERS':
      return {
        past: [],
        present: { layers: action.layers, formatOverrides: action.formatOverrides || {} },
        future: [],
      }

    case 'UPDATE_LAYER': {
      const newLayers = state.present.layers.map(l =>
        l.id === action.layerId ? { ...l, ...action.updates } : l
      )
      return {
        past: pushHistory(state),
        present: { ...state.present, layers: newLayers },
        future: [],
      }
    }

    case 'UPDATE_LAYER_FORMAT': {
      const { layerId, updates, formatLabel } = action
      const prev = state.present.formatOverrides
      const formatMap = prev[formatLabel] || {}
      const layerOverrides = formatMap[layerId] || {}
      return {
        past: pushHistory(state),
        present: {
          ...state.present,
          formatOverrides: {
            ...prev,
            [formatLabel]: {
              ...formatMap,
              [layerId]: { ...layerOverrides, ...updates },
            },
          },
        },
        future: [],
      }
    }

    case 'RESET_FORMAT_OVERRIDE': {
      const { layerId, formatLabel } = action
      const prev = state.present.formatOverrides
      const formatMap = { ...prev[formatLabel] }
      delete formatMap[layerId]
      return {
        past: pushHistory(state),
        present: {
          ...state.present,
          formatOverrides: {
            ...prev,
            [formatLabel]: formatMap,
          },
        },
        future: [],
      }
    }

    case 'REORDER_LAYERS':
      return {
        past: pushHistory(state),
        present: { ...state.present, layers: action.layers },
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
    present: { layers: [], formatOverrides: {} },
    future: [],
  })

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Debounced localStorage save
  useEffect(() => {
    if (state.present.layers.length === 0) return

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTemplateOverrides(templateId, {
        layers: state.present.layers,
        name: templateName,
        formatOverrides: state.present.formatOverrides,
      })
    }, 300)

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [state.present, templateId, templateName])

  const setLayers = useCallback((layers: Layer[], formatOverrides?: FormatOverrides) => {
    dispatch({ type: 'SET_LAYERS', layers, formatOverrides })
  }, [])

  const updateLayer = useCallback((layerId: string, updates: Partial<Layer>) => {
    dispatch({ type: 'UPDATE_LAYER', layerId, updates })
  }, [])

  const updateLayerForFormat = useCallback((layerId: string, updates: Partial<Layer>, formatLabel: string) => {
    dispatch({ type: 'UPDATE_LAYER_FORMAT', layerId, updates, formatLabel })
  }, [])

  const resetFormatOverride = useCallback((layerId: string, formatLabel: string) => {
    dispatch({ type: 'RESET_FORMAT_OVERRIDE', layerId, formatLabel })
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
    layers: state.present.layers,
    formatOverrides: state.present.formatOverrides,
    updateLayer,
    updateLayerForFormat,
    resetFormatOverride,
    reorderLayers,
    setLayers,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  }
}
