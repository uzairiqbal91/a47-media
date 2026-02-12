type LogLevel = 'debug' | 'info' | 'warn' | 'error'

class Logger {
  private context: string
  private isDevelopment: boolean

  constructor(context: string) {
    this.context = context
    this.isDevelopment = process.env.NODE_ENV === 'development'
  }

  debug(message: string, data?: any) {
    if (this.isDevelopment) {
      console.log(`[DEBUG][${this.context}]`, message, data || '')
    }
  }

  info(message: string, data?: any) {
    console.info(`[INFO][${this.context}]`, message, data || '')
  }

  warn(message: string, data?: any) {
    console.warn(`[WARN][${this.context}]`, message, data || '')
  }

  error(message: string, error?: Error, data?: any) {
    console.error(`[ERROR][${this.context}]`, message, data || '')
    if (error?.stack) console.error('Stack:', error.stack)
  }

  // API logging helper
  apiCall(method: string, endpoint: string, data?: any) {
    if (this.isDevelopment) {
      console.log(`[API][${this.context}] ${method} ${endpoint}`, data || '')
    }
  }

  // Success logging
  success(message: string, data?: any) {
    console.log(`[SUCCESS][${this.context}]`, message, data || '')
  }
}

export function createLogger(context: string): Logger {
  return new Logger(context)
}

export const logger = createLogger('App')
