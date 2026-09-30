'use client'

/**
 * Creator New Direction for client-only trees that no server page can pass a prop into (the auth pages
 * are 'use client' pages). A server layout reads isCreatorNewDirectionEnabled() and wraps its children in
 * <NewDirectionProvider value>; components read useNewDirection(). Default false: anything rendered
 * outside a provider (tests, other routes) keeps today's look.
 */

import { createContext, useContext, type ReactNode } from 'react'

const NewDirectionContext = createContext(false)

export function NewDirectionProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <NewDirectionContext.Provider value={value}>{children}</NewDirectionContext.Provider>
}

export function useNewDirection() {
  return useContext(NewDirectionContext)
}
