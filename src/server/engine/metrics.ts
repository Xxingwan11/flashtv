/** Daily in-memory search/play metrics with UTC-day rollover. */

export interface TopSearch {
  query: string;
  count: number;
}

export interface MetricsSnapshot {
  date: string;
  searchCount: number;
  playCount: number;
  topSearches: TopSearch[];
}

function todayUtc(): string {
  return new Date(Date.now()).toISOString().slice(0, 10);
}

export class MetricsTracker {
  private date = todayUtc();
  private searchCount = 0;
  private playCount = 0;
  private searches = new Map<string, number>();

  private rollover(): void {
    const today = todayUtc();
    if (today === this.date) return;
    this.date = today;
    this.searchCount = 0;
    this.playCount = 0;
    this.searches.clear();
  }

  recordSearch(q: string): void {
    this.rollover();
    const query = q.trim();
    if (!query) return;
    this.searchCount += 1;
    this.searches.set(query, (this.searches.get(query) ?? 0) + 1);
  }

  recordPlay(): void {
    this.rollover();
    this.playCount += 1;
  }

  topSearches(limit = 10): TopSearch[] {
    this.rollover();
    return [...this.searches.entries()]
      .map(([query, count]) => ({ query, count }))
      .sort((a, b) => b.count - a.count || (a.query < b.query ? -1 : 1))
      .slice(0, Math.max(0, limit));
  }

  snapshot(): MetricsSnapshot {
    this.rollover();
    return {
      date: this.date,
      searchCount: this.searchCount,
      playCount: this.playCount,
      topSearches: this.topSearches(),
    };
  }
}
