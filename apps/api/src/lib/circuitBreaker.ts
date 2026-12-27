export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  name: string;
  failureThreshold: number;
  cooldownMs: number;
  timeoutMs: number;
}

/**
 * Protects unstable or non-critical dependencies with open/half-open states,
 * explicit timeouts, and fallback support (SRS Req #16 & #30).
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failures = 0;
  private openedAt = 0;

  constructor(private readonly options: CircuitBreakerOptions) {}

  getState(): CircuitState {
    if (this.state === 'open' && Date.now() - this.openedAt >= this.options.cooldownMs) {
      this.state = 'half-open';
    }
    return this.state;
  }

  async execute<T>(fn: () => Promise<T>, fallback: () => T | Promise<T>): Promise<T> {
    const currentState = this.getState();
    if (currentState === 'open') {
      return fallback();
    }

    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race<T>([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`CircuitBreaker[${this.options.name}] timed out`));
          }, this.options.timeoutMs);
        }),
      ]);
      this.failures = 0;
      this.state = 'closed';
      return result;
    } catch {
      this.failures += 1;
      if (this.failures >= this.options.failureThreshold || this.state === 'half-open') {
        this.state = 'open';
        this.openedAt = Date.now();
      }
      return fallback();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
