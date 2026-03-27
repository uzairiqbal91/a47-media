'use client'

import React, { Component, ReactNode } from 'react'
import { createLogger } from '@/lib/utils'

const logger = createLogger('ErrorBoundary')

interface Props {
  children: ReactNode
  fallback?: ReactNode
  context?: string
}

interface State {
  hasError: boolean
  error?: Error
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error(`React Error in ${this.props.context || 'Unknown'}`, error, {
      componentStack: errorInfo.componentStack
    })
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback

      // Default fallback UI with error details in dev mode
      return (
        <div className="min-h-[400px] flex items-center justify-center p-8">
          <div className="max-w-md bg-destructive/5 border border-destructive/20 rounded-lg p-6">
            <h3 className="text-destructive font-semibold mb-2">Something went wrong</h3>
            <p className="text-destructive/80 text-sm mb-4">
              An unexpected error occurred. Please refresh the page.
            </p>
            {process.env.NODE_ENV === 'development' && this.state.error && (
              <details className="text-xs text-destructive/70 mb-3">
                <summary className="cursor-pointer hover:underline">Error Details (dev only)</summary>
                <pre className="bg-destructive/10 p-2 rounded overflow-auto max-h-40 mt-2">
                  {this.state.error.stack}
                </pre>
              </details>
            )}
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-destructive text-destructive-foreground rounded-[8px] text-sm hover:bg-destructive/90 transition-all duration-300"
            >
              Reload Page
            </button>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
