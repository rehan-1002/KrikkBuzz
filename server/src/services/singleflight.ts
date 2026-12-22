/**
 * Singleflight (Request Coalescing)
 * When N identical public/idempotent requests arrive at the same millisecond,
 * only the first executes `fn()`; the remaining N-1 await the exact same Promise.
 *
 * SECURITY RULE: NEVER use across private/mutating per-user endpoints (predictions, auth, wallet).
 */
class Singleflight {
  private inFlight = new Map<string, Promise<unknown>>();
  public coalescedHits = 0;

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      this.coalescedHits += 1;
      return existing;
    }

    const promise = fn().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  stats() {
    return {
      inFlightKeys: this.inFlight.size,
      coalescedHits: this.coalescedHits,
    };
  }
}

export const singleflight = new Singleflight();
