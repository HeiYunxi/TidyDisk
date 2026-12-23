import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CleanupHistoryEntry, CleanupHistorySummary } from './types';

const MAX_HISTORY_ENTRIES = 100;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export type RecordCleanupHistoryInput = Omit<CleanupHistoryEntry, 'id'> & {
  id?: string;
};

export class CleanupHistoryStore {
  private readonly filePath: string;

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, 'cleanup-history.json');
  }

  async load(): Promise<CleanupHistoryEntry[]> {
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is CleanupHistoryEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.timestamp === 'number' &&
          typeof item.freedBytes === 'number' &&
          typeof item.deletedCount === 'number'
      );
    } catch {
      return [];
    }
  }

  async record(input: RecordCleanupHistoryInput): Promise<CleanupHistoryEntry> {
    const existing = await this.load();
    const entry: CleanupHistoryEntry = {
      id: input.id || crypto.randomUUID(),
      timestamp: Number.isFinite(input.timestamp) ? input.timestamp : Date.now(),
      mode: input.mode,
      freedBytes: Math.max(0, Number(input.freedBytes) || 0),
      deletedCount: Math.max(0, Number(input.deletedCount) || 0),
      failedCount: Math.max(0, Number(input.failedCount) || 0),
    };

    const next = [entry, ...existing]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, MAX_HISTORY_ENTRIES);

    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.promises.writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf-8');
    return entry;
  }

  async getSummary(now = Date.now()): Promise<CleanupHistorySummary> {
    const entries = await this.load();
    const sorted = [...entries].sort((a, b) => b.timestamp - a.timestamp);
    const cutoff30d = now - THIRTY_DAYS_MS;

    let lifetimeFreedBytes = 0;
    let last30DaysFreedBytes = 0;
    let totalDeletedItems = 0;

    for (const item of sorted) {
      lifetimeFreedBytes += item.freedBytes;
      totalDeletedItems += item.deletedCount;
      if (item.timestamp >= cutoff30d) {
        last30DaysFreedBytes += item.freedBytes;
      }
    }

    return {
      lifetimeFreedBytes,
      last30DaysFreedBytes,
      totalRuns: sorted.length,
      totalDeletedItems,
      recent: sorted.slice(0, 20),
    };
  }
}
