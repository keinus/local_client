import { setTimeout as delay } from 'node:timers/promises';

const networkErrors = new Set([
  'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'EHOSTDOWN', 'ECONNABORTED', 'ECONNRESET',
  'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', 'EADDRNOTAVAIL'
]);
const maxWaitMs = 180_000;

// Keep the deadline across Codex's own stream retries, but never across runs.
export function createNetworkRecovery(onRetry: (code: string, limit: number) => void, wait = delay<void>) {
  let deadline = 0;
  const timeout = () => Object.assign(new Error('Model connection unavailable for 3 minutes'), {
    code: 'MODEL_NETWORK_TIMEOUT'
  });
  return async function withNetworkRecovery<T>(signal: AbortSignal, send: (signal: AbortSignal) => Promise<T>) {
    while (true) {
      signal.throwIfAborted();
      const remaining = deadline - performance.now();
      if (deadline && remaining <= 0) throw timeout();
      const attempt = new AbortController();
      const timer = deadline ? setTimeout(() => attempt.abort(timeout()), remaining) : undefined;
      try {
        const response = await send(timer ? AbortSignal.any([signal, attempt.signal]) : signal);
        deadline = 0;
        return response;
      } catch (error) {
        signal.throwIfAborted();
        attempt.signal.throwIfAborted();
        if (!networkErrors.has(error?.code)) throw error;
        if (!deadline) {
          deadline = performance.now() + maxWaitMs;
          onRetry(error.code, maxWaitMs);
        }
      } finally {
        clearTimeout(timer);
      }
      await wait(Math.min(2000, deadline - performance.now()), undefined, { signal });
    }
  };
}
