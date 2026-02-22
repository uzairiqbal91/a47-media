import type { TaskStatusResponse } from '../types.js';
import { logger } from '../logger.js';

export interface DashScopeClientConfig {
  apiKey: string;
  baseUrl: string;
  requestTimeoutMs: number;
}

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503]);
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;

export class DashScopeClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(config: DashScopeClientConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl;
    this.timeoutMs = config.requestTimeoutMs;
  }

  async submitTask(path: string, payload: unknown): Promise<string> {
    const url = `${this.baseUrl}${path}`;
    logger.info({ url }, 'DashScope: Submitting async task');

    const response = await this.request<{ output: { task_id?: string } }>(
      'POST',
      path,
      {
        body: payload,
        headers: { 'X-DashScope-Async': 'enable' },
      },
    );

    const taskId = response.output?.task_id;
    if (!taskId) {
      throw new Error(`No task_id in response: ${JSON.stringify(response)}`);
    }

    logger.info({ taskId }, 'DashScope: Task created');
    return taskId;
  }

  async submitSync<T = unknown>(path: string, payload: unknown): Promise<T> {
    logger.info({ path }, 'DashScope: Submitting sync request');

    return this.request<T>('POST', path, {
      body: payload,
      timeoutMs: 180_000,
    });
  }

  /**
   * Submit a streaming (SSE) request and collect the full response.
   * Used by wan2.6-image T2I which requires enable_interleave + streaming.
   * Returns the raw SSE text for caller to parse.
   */
  async submitSSE(path: string, payload: unknown, timeoutMs = 180_000): Promise<string> {
    const url = `${this.baseUrl}${path}`;
    logger.info({ path }, 'DashScope: Submitting SSE streaming request');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'X-DashScope-Sse': 'enable',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`SSE ${path} failed: ${response.status} - ${errorText}`);
      }

      const responseText = await response.text();
      return responseText;
    } catch (error) {
      clearTimeout(timeout);
      throw error;
    }
  }

  async queryTask(taskId: string): Promise<TaskStatusResponse> {
    return this.request<TaskStatusResponse>('GET', `/tasks/${taskId}`, {
      headers: {},
    });
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      ...options.headers,
    };

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
    }

    const requestTimeout = options.timeoutMs ?? this.timeoutMs;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), requestTimeout);

        const response = await fetch(url, {
          method,
          headers,
          body: options.body ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (response.ok) {
          return (await response.json()) as T;
        }

        const errorText = await response.text();

        if (RETRYABLE_STATUS_CODES.has(response.status) && attempt < MAX_RETRIES) {
          const delay = INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
          logger.warn(
            { status: response.status, attempt, delay },
            'DashScope: Retryable error, waiting',
          );
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        throw new Error(
          `${method} ${path} failed: ${response.status} - ${errorText}`,
        );
      } catch (error) {
        if ((error as Error).message?.includes('failed:')) throw error;

        lastError = error as Error;

        if (attempt < MAX_RETRIES) {
          const delay = INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
          logger.warn(
            { error: (error as Error).message, attempt, delay },
            'DashScope: Request failed, retrying',
          );
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
      }
    }

    throw new Error(
      `Request failed after ${MAX_RETRIES} attempts: ${lastError?.message}`,
    );
  }
}
