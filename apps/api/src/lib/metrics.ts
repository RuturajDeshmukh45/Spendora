interface RouteStats {
  samplesMs: number[];
  count: number;
  errorCount: number;
}

const MAX_SAMPLES_PER_ROUTE = 500;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

export class MetricsRegistry {
  private readonly routes = new Map<string, RouteStats>();
  private rateLimitedCount = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private slowQueryCount = 0;
  private dbErrors = 0;

  recordRequest(routeKey: string, durationMs: number, statusCode: number): void {
    let entry = this.routes.get(routeKey);
    if (!entry) {
      entry = { samplesMs: [], count: 0, errorCount: 0 };
      this.routes.set(routeKey, entry);
    }
    entry.count += 1;
    if (statusCode >= 500) {
      entry.errorCount += 1;
    }
    if (statusCode === 429) {
      this.rateLimitedCount += 1;
    }
    entry.samplesMs.push(durationMs);
    if (entry.samplesMs.length > MAX_SAMPLES_PER_ROUTE) {
      entry.samplesMs.shift();
    }
  }

  recordCacheHit(): void {
    this.cacheHits += 1;
  }

  recordCacheMiss(): void {
    this.cacheMisses += 1;
  }

  recordSlowQuery(): void {
    this.slowQueryCount += 1;
  }

  recordDbError(): void {
    this.dbErrors += 1;
  }

  snapshot() {
    const routeMetrics: Record<
      string,
      { count: number; errorCount: number; p50Ms: number; p95Ms: number; p99Ms: number }
    > = {};

    let totalRequests = 0;
    let totalErrors = 0;
    const allSamples: number[] = [];

    for (const [key, stats] of this.routes.entries()) {
      totalRequests += stats.count;
      totalErrors += stats.errorCount;
      const sorted = [...stats.samplesMs].sort((a, b) => a - b);
      allSamples.push(...sorted);
      routeMetrics[key] = {
        count: stats.count,
        errorCount: stats.errorCount,
        p50Ms: percentile(sorted, 50),
        p95Ms: percentile(sorted, 95),
        p99Ms: percentile(sorted, 99),
      };
    }

    const sortedAll = allSamples.sort((a, b) => a - b);
    const cacheTotal = this.cacheHits + this.cacheMisses;

    return {
      api: {
        totalRequests,
        totalErrors,
        errorRate: totalRequests > 0 ? Number((totalErrors / totalRequests).toFixed(4)) : 0,
        rateLimitedCount: this.rateLimitedCount,
        latencyMs: {
          p50: percentile(sortedAll, 50),
          p95: percentile(sortedAll, 95),
          p99: percentile(sortedAll, 99),
        },
        routes: routeMetrics,
      },
      cache: {
        hits: this.cacheHits,
        misses: this.cacheMisses,
        hitRatio: cacheTotal > 0 ? Number((this.cacheHits / cacheTotal).toFixed(4)) : 0,
      },
      database: {
        slowQueries: this.slowQueryCount,
        errors: this.dbErrors,
      },
    };
  }
}

export const metrics = new MetricsRegistry();
