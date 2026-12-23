import fs from 'fs';
import path from 'path';
import {
  applyOrganizePlan,
  createOrganizePlan,
  OrganizeHistoryStore,
} from './organizerService';
import { WatchOrganizeConfig, WatchStatus } from './types';

export interface WatcherServiceOptions {
  onAutoOrganized?: (status: WatchStatus, movedCount: number) => void;
  onStatusChange?: (status: WatchStatus) => void;
}

/**
 * Cross-platform real-time folder watcher with debounced auto-organization.
 * Uses Node's built-in fs.watch (non-recursive, persistent: false) and shares
 * OrganizeHistoryStore so every auto-organized batch is 100% undoable.
 */
export class DirectoryWatcherService {
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private config: WatchOrganizeConfig | null = null;
  private isOrganizing = false;
  private pendingRescan = false;

  private status: WatchStatus = {
    running: false,
    targetDir: '',
    totalAutoMoved: 0,
    lastRunAt: null,
    lastError: null,
  };

  constructor(
    private readonly historyStore: OrganizeHistoryStore,
    private readonly options: WatcherServiceOptions = {}
  ) {}

  getStatus(): WatchStatus {
    return { ...this.status };
  }

  start(config: WatchOrganizeConfig): WatchStatus {
    const prevTargetDir = this.status.targetDir;
    this.clearResources();

    if (!config.enabled || !config.targetDir?.trim()) {
      this.config = null;
      this.status = {
        ...this.status,
        running: false,
        targetDir: config.targetDir ? path.resolve(config.targetDir) : '',
        lastError: config.enabled ? '请先选择有效的监听目录' : null,
      };
      this.emitStatusChange();
      return this.getStatus();
    }

    const resolvedDir = path.resolve(config.targetDir.trim());
    try {
      const stat = fs.statSync(resolvedDir);
      if (!stat.isDirectory()) {
        throw new Error('目标路径不是文件夹');
      }
    } catch (err) {
      this.config = null;
      this.status = {
        ...this.status,
        running: false,
        targetDir: resolvedDir,
        lastError: `监听目录不可用：${err instanceof Error ? err.message : String(err)}`,
      };
      this.emitStatusChange();
      return this.getStatus();
    }

    const normalizedConfig: WatchOrganizeConfig = {
      enabled: true,
      targetDir: resolvedDir,
      strategy: config.strategy || 'by-type',
      dateFormat: config.dateFormat || 'YYYY-MM',
      debounceSeconds:
        typeof config.debounceSeconds === 'number' && config.debounceSeconds > 0
          ? config.debounceSeconds
          : 5,
    };

    try {
      const watcher = fs.watch(resolvedDir, { persistent: false }, () => {
        if (!this.status.running) return;
        this.scheduleOrganize();
      });

      watcher.on('error', (err) => {
        this.clearResources();
        this.config = null;
        this.status = {
          ...this.status,
          running: false,
          lastError: `目录监听中断：${err instanceof Error ? err.message : String(err)}`,
        };
        this.emitStatusChange();
      });

      this.watcher = watcher;
      this.config = normalizedConfig;

      const targetChanged = prevTargetDir && prevTargetDir !== resolvedDir;
      this.status = {
        running: true,
        targetDir: resolvedDir,
        totalAutoMoved: targetChanged ? 0 : this.status.totalAutoMoved,
        lastRunAt: targetChanged ? null : this.status.lastRunAt,
        lastError: null,
      };
      this.emitStatusChange();
      return this.getStatus();
    } catch (err) {
      this.clearResources();
      this.config = null;
      this.status = {
        ...this.status,
        running: false,
        targetDir: resolvedDir,
        lastError: `无法启动目录监听：${err instanceof Error ? err.message : String(err)}`,
      };
      this.emitStatusChange();
      return this.getStatus();
    }
  }

  stop(): WatchStatus {
    this.clearResources();
    this.config = null;
    this.status = {
      ...this.status,
      running: false,
    };
    this.emitStatusChange();
    return this.getStatus();
  }

  private clearResources(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Ignore close errors
      }
      this.watcher = null;
    }
    this.pendingRescan = false;
  }

  private scheduleOrganize(): void {
    if (!this.config || !this.status.running) return;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    const delayMs = Math.max(50, Math.round(this.config.debounceSeconds * 1000));
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.runOrganizeOnce();
    }, delayMs);
  }

  private async runOrganizeOnce(): Promise<void> {
    if (!this.config || !this.status.running) return;

    if (this.isOrganizing) {
      this.pendingRescan = true;
      return;
    }

    this.isOrganizing = true;
    this.pendingRescan = false;
    const activeConfig = this.config;

    try {
      const plan = await createOrganizePlan({
        targetDir: activeConfig.targetDir,
        strategy: activeConfig.strategy,
        dateFormat: activeConfig.dateFormat,
        ignoreHidden: true,
        skipActiveDownloads: true,
        includeSubfolders: false,
      });

      if (!this.status.running || plan.moves.length === 0) {
        return;
      }

      const result = await applyOrganizePlan(plan, null, this.historyStore);

      if (result.movedCount > 0) {
        this.status = {
          ...this.status,
          totalAutoMoved: this.status.totalAutoMoved + result.movedCount,
          lastRunAt: Date.now(),
          lastError: result.failed.length > 0 ? result.failed[0].error : null,
        };
        const snapshot = this.getStatus();
        this.options.onStatusChange?.(snapshot);
        this.options.onAutoOrganized?.(snapshot, result.movedCount);
      } else if (result.failed.length > 0) {
        this.status = {
          ...this.status,
          lastError: result.failed[0].error,
        };
        this.emitStatusChange();
      }
    } catch (err) {
      this.status = {
        ...this.status,
        lastError: err instanceof Error ? err.message : String(err),
      };
      this.emitStatusChange();
    } finally {
      this.isOrganizing = false;
      if (this.pendingRescan && this.status.running) {
        this.pendingRescan = false;
        this.scheduleOrganize();
      }
    }
  }

  private emitStatusChange(): void {
    this.options.onStatusChange?.(this.getStatus());
  }
}
