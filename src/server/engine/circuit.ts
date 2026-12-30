export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

/** Exponential backoff ladder: 30m -> 6h -> 24h. */
export const DEFAULT_BACKOFF_MS = [30 * 60_000, 6 * 3_600_000, 24 * 3_600_000];

interface DomainRecord {
  state: CircuitState;
  failures: number;
  notBefore: number;
  latencyMs: number;
  samples: number;
}

const EMA_ALPHA = 0.3;

export class CircuitBreaker {
  private domains = new Map<string, DomainRecord>();

  constructor(
    private failureThreshold = 3,
    private backoffMs: number[] = DEFAULT_BACKOFF_MS,
  ) {}

  private record(domain: string): DomainRecord {
    let r = this.domains.get(domain);
    if (!r) {
      r = { state: "CLOSED", failures: 0, notBefore: 0, latencyMs: 0, samples: 0 };
      this.domains.set(domain, r);
    }
    return r;
  }

  private backoffFor(failures: number): number {
    const idx = Math.min(Math.max(failures - 1, 0), this.backoffMs.length - 1);
    return this.backoffMs[idx] ?? 0;
  }

  /** True when a request may proceed. OPEN flips to HALF_OPEN once backoff elapsed. */
  canRequest(domain: string, now = Date.now()): boolean {
    const r = this.record(domain);
    if (r.state === "CLOSED" || r.state === "HALF_OPEN") return true;
    if (now >= r.notBefore) {
      r.state = "HALF_OPEN";
      return true;
    }
    return false;
  }

  state(domain: string, now = Date.now()): CircuitState {
    const r = this.record(domain);
    if (r.state === "OPEN" && now >= r.notBefore) r.state = "HALF_OPEN";
    return r.state;
  }

  onSuccess(domain: string, latencyMs = 0): void {
    const r = this.record(domain);
    r.samples += 1;
    r.latencyMs = r.samples === 1 ? latencyMs : EMA_ALPHA * latencyMs + (1 - EMA_ALPHA) * r.latencyMs;
    r.failures = 0;
    r.state = "CLOSED";
    r.notBefore = 0;
  }

  onFailure(domain: string, now = Date.now()): void {
    const r = this.record(domain);
    if (r.state === "HALF_OPEN") {
      r.failures += 1;
      r.state = "OPEN";
      r.notBefore = now + this.backoffFor(r.failures);
      return;
    }
    r.failures += 1;
    if (r.failures >= this.failureThreshold) {
      r.state = "OPEN";
      r.notBefore = now + this.backoffFor(r.failures);
    }
  }

  latencyMs(domain: string): number {
    return this.record(domain).latencyMs;
  }
}
