import type { LiveProgressEvent, OptimizationRun } from '../types/routix.ts';

export class ApiError extends Error {
  status: number;
  details?: string[];

  constructor(message: string, status: number, details?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export async function readJsonSafely<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  const text = await response.text();
  if (!text.trim()) {
    throw new ApiError(
      `Empty response from server (HTTP ${response.status}).`,
      response.status,
    );
  }
  if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
    throw new ApiError(
      `Server returned HTML instead of JSON (HTTP ${response.status}). Check that the backend API is running.`,
      response.status,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(
      `Server returned malformed JSON (HTTP ${response.status}).`,
      response.status,
    );
  }
}

export async function fetchJsonWithRetry<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number; retries?: number } = {},
): Promise<T> {
  const { timeoutMs = 20000, retries = 2, ...fetchOptions } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        signal: fetchOptions.signal ?? controller.signal,
      });
      const data = await readJsonSafely<T & { error?: string; details?: string[] }>(response);

      if (!response.ok) {
        const err = new ApiError(
          data.error || `Request failed with status ${response.status}`,
          response.status,
          data.details,
        );
        // Do not retry 4xx client validation errors
        if (response.status >= 400 && response.status < 500) {
          throw err;
        }
        throw err;
      }
      return data;
    } catch (err) {
      lastError = err;
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if ((err as Error)?.name === 'AbortError' && fetchOptions.signal?.aborted) {
        throw new Error('Request cancelled by user.');
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    } finally {
      window.clearTimeout(timer);
    }
  }

  if ((lastError as Error)?.name === 'AbortError') {
    throw new Error('Optimization request timed out. Try a shorter time budget or retry.');
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

// Stream NDJSON live optimization progress events with timeout, cancellation, and JSON fallback
export async function streamOptimization(
  payload: Record<string, unknown>,
  onProgress: (event: LiveProgressEvent) => void,
  options: { timeoutMs?: number; signal?: AbortSignal; endpoint?: string } = {},
): Promise<OptimizationRun> {
  const endpoint = options.endpoint ?? '/api/optimize/stream';
  const timeoutMs = options.timeoutMs ?? Math.max(25000, ((Number(payload.seconds) || 6) + 25) * 1000);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';

    // Handle immediate JSON error responses safely
    if (!response.ok) {
      const errData = await readJsonSafely<{ error?: string; details?: string[] }>(response);
      const msg = errData.error || (errData.details?.length ? errData.details.join('; ') : `HTTP ${response.status}`);
      throw new ApiError(msg, response.status, errData.details);
    }

    // If server responded with plain JSON instead of NDJSON stream
    if (contentType.includes('application/json') || !response.body) {
      const run = await readJsonSafely<OptimizationRun>(response);
      validateRunShape(run);
      return run;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalRun: OptimizationRun | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        let evt: LiveProgressEvent;
        try {
          evt = JSON.parse(line) as LiveProgressEvent;
        } catch {
          continue;
        }
        onProgress(evt);
        if (evt.type === 'error') {
          throw new Error(evt.error || evt.message || 'Optimization failed.');
        }
        if (evt.type === 'result' && evt.result) {
          finalRun = evt.result;
        }
      }
    }

    if (buffer.trim()) {
      try {
        const tail = JSON.parse(buffer.trim()) as LiveProgressEvent;
        onProgress(tail);
        if (tail.type === 'error') {
          throw new Error(tail.error || tail.message || 'Optimization failed.');
        }
        if (tail.type === 'result' && tail.result) {
          finalRun = tail.result;
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes('JSON')) throw err;
      }
    }

    if (!finalRun) {
      throw new Error('Optimization stream ended before returning final results. Please retry.');
    }

    validateRunShape(finalRun);
    return finalRun;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      if (options.signal?.aborted) {
        throw new Error('Optimization cancelled by user.');
      }
      throw new Error('Optimization timed out before completion. Try a shorter time budget or retry.');
    }
    throw err instanceof Error ? err : new Error('Optimization failed due to an unexpected error.');
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

export function validateRunShape(run: OptimizationRun): void {
  if (!run || typeof run !== 'object') {
    throw new Error('Received empty or invalid optimization result.');
  }
  if (!Array.isArray(run.routes)) {
    throw new Error('Optimization result is missing routes array.');
  }
  if (typeof run.totalDistance !== 'number' || !Number.isFinite(run.totalDistance)) {
    throw new Error('Optimization result contains invalid total distance.');
  }
  // Ensure optional diagnostic arrays always exist
  run.unassignedCustomers = Array.isArray(run.unassignedCustomers) ? run.unassignedCustomers : [];
  run.depotAssignments = Array.isArray(run.depotAssignments) ? run.depotAssignments : [];
  run.vehicleAllocations = Array.isArray(run.vehicleAllocations) ? run.vehicleAllocations : [];
  run.stages = Array.isArray(run.stages) ? run.stages : [];
  run.errors = Array.isArray(run.errors) ? run.errors : [];
  run.history = Array.isArray(run.history) ? run.history : [];
  run.log = Array.isArray(run.log) ? run.log : [];
}
