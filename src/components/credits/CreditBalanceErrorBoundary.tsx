'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { CreditBalanceFallbackProvider } from './CreditBalanceProvider'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
}

export class CreditBalanceErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[CreditBalanceProvider crashed]', error, info)
  }

  render() {
    if (this.state.hasError) {
      return <CreditBalanceFallbackProvider>{this.props.children}</CreditBalanceFallbackProvider>
    }
    return this.props.children
  }
}
