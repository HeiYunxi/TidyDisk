import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  CleanableEntry,
  CleanableRuleResult,
  CleanerRule,
  CleanExecutionResult,
  CleanScanSummary,
  DeleteMode,
  DevJunkProjectItem,
} from './types';
import { CLEANER_RULES } from './cleanerRules';
import { expandPath, getPlatform, isProtectedPath } from './platform';

const MAX_DIR_DEPTH = 16;

/**
 * Recursively computes size of a file or directory safely (no symlink traversal).
 */
export async function computePathSize(targetPath: string, depth = 0): Promise<number> {
  if (depth > MAX_DIR_DEPTH) return 0;
  try {
    const lstat = await fs.promises.lstat(targetPath);
    if (lstat.isSymbolicLink()) return 0;
    if (!lstat.isDirectory()) return lstat.size;

    const entries = await fs.promises.readdir(targetPath, { withFileTypes: true });
    let total = 0;
    const batchSize = 24;
    for (let i = 0; i < entries.length; i += batchSize) {
      const slice = entries.slice(i, i + batchSize);
      const sizes = await Promise.all(
        slice.map(async (entry) => {
          if (entry.isSymbolicLink()) return 0;
          const child = path.join(targetPath, entry.name);
          if (entry.isDirectory()) {
            return computePathSize(child, depth + 1);
          }
          try {
            const st = await fs.promises.lstat(child);
            return st.isSymbolicLink() ? 0 : st.size;
          } catch {
            return 0;
          }
        })
      );
      for (const s of sizes) total += s;
    }
    return total;
  } catch {
    return 0;
  }
}

export async function scanSingleRule(rule: CleanerRule): Promise<CleanableRuleResult> {
  const entries: CleanableEntry[] = [];
  const matchedRoots: string[] = [];
  const seenPaths = new Set<string>();
  const now = Date.now();
  const minAgeMs = rule.olderThanDays ? rule.olderThanDays * 24 * 60 * 60 * 1000 : 0;
  const extSet = rule.extensions ? new Set(rule.extensions.map((e) => e.toLowerCase())) : null;

  for (const rawPath of rule.paths) {
    const resolved = expandPath(rawPath);
    if (!resolved || seenPaths.has(resolved)) continue;
    seenPaths.add(resolved);

    try {
      const rootStat = await fs.promises.lstat(resolved);
      if (rootStat.isSymbolicLink()) continue;
      matchedRoots.push(resolved);

      if (rootStat.isDirectory() && rule.cleanContentsOnly) {
        const dirents = await fs.promises.readdir(resolved, { withFileTypes: true });
        const batchSize = 16;
        for (let i = 0; i < dirents.length; i += batchSize) {
          const batch = dirents.slice(i, i + batchSize);
          const scanned = await Promise.all(
            batch.map(async (dirent): Promise<CleanableEntry | null> => {
              if (dirent.isSymbolicLink()) return null;
              const childPath = path.join(resolved, dirent.name);
              if (isProtectedPath(childPath)) return null;

              try {
                const st = await fs.promises.lstat(childPath);
                if (st.isSymbolicLink()) return null;

                if (extSet) {
                  if (st.isDirectory()) return null;
                  const ext = path.extname(dirent.name).toLowerCase();
                  if (!extSet.has(ext)) return null;
                }

                if (minAgeMs > 0 && now - st.mtimeMs < minAgeMs) {
                  return null;
                }

                const size = st.isDirectory() ? await computePathSize(childPath) : st.size;
                if (size <= 0 && !st.isDirectory()) return null;

                return {
                  path: childPath,
                  name: dirent.name,
                  size,
                  isDirectory: st.isDirectory(),
                  modifiedAt: st.mtimeMs,
                };
              } catch {
                return null;
              }
            })
          );
          for (const item of scanned) {
            if (item) entries.push(item);
          }
        }
      } else if (!isProtectedPath(resolved)) {
        const size = rootStat.isDirectory() ? await computePathSize(resolved) : rootStat.size;
        entries.push({
          path: resolved,
          name: path.basename(resolved),
          size,
          isDirectory: rootStat.isDirectory(),
          modifiedAt: rootStat.mtimeMs,
        });
      }
    } catch {
      // Path does not exist or permission denied - silently skip
    }
  }

  entries.sort((a, b) => b.size - a.size);
  const totalSize = entries.reduce((sum, item) => sum + item.size, 0);

  return {
    ruleId: rule.id,
    name: rule.name,
    description: rule.description,
    category: rule.category,
    risk: rule.risk,
    totalSize,
    itemCount: entries.length,
    entries,
    matchedRoots,
  };
}

export async function scanCleanableFiles(customRules?: CleanerRule[]): Promise<CleanScanSummary> {
  const start = Date.now();
  const platform = getPlatform();
  const activeRules = (customRules || CLEANER_RULES).filter((r) =>
    r.platforms.includes(platform)
  );

  const results = await Promise.all(activeRules.map((rule) => scanSingleRule(rule)));

  // Keep rules that exist or have items, sorted by reclaimable size descending
  const sorted = results.sort((a, b) => b.totalSize - a.totalSize);
  const totalSize = sorted.reduce((sum, r) => sum + r.totalSize, 0);
  const totalItems = sorted.reduce((sum, r) => sum + r.itemCount, 0);

  return {
    totalSize,
    totalItems,
    rules: sorted,
    scannedAt: Date.now(),
    durationMs: Date.now() - start,
  };
}

const DEV_JUNK_NAMES = new Set<DevJunkProjectItem['kind']>([
  'node_modules',
  '.next',
  'dist',
  'build',
  'target',
  '__pycache__',
  '.venv',
  '.gradle',
]);

/**
 * Scans a chosen workspace directory for heavy developer artifact directories
 * (node_modules, target, .next, dist, __pycache__, etc.).
 */
export async function scanDevJunkInDirectory(
  rootDir: string,
  maxDepth = 5
): Promise<DevJunkProjectItem[]> {
  const items: DevJunkProjectItem[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirents) {
      if (!dirent.isDirectory() || dirent.isSymbolicLink()) continue;
      if (dirent.name === '.git') continue;

      const fullPath = path.join(dir, dirent.name);
      if (DEV_JUNK_NAMES.has(dirent.name as DevJunkProjectItem['kind'])) {
        try {
          const st = await fs.promises.lstat(fullPath);
          const size = await computePathSize(fullPath);
          if (size > 0) {
            items.push({
              id: fullPath,
              projectName: path.basename(dir),
              kind: dirent.name as DevJunkProjectItem['kind'],
              path: fullPath,
              size,
              modifiedAt: st.mtimeMs,
            });
          }
        } catch {
          // Ignore unreadable
        }
        // Do not descend into matched junk directory (e.g. nested node_modules)
        continue;
      }

      if (!dirent.name.startsWith('.')) {
        await walk(fullPath, depth + 1);
      }
    }
  }

  await walk(path.resolve(rootDir), 0);
  items.sort((a, b) => b.size - a.size);
  return items;
}

export type TrashHandler = (targetPath: string) => Promise<void>;

function isSameOrChildPath(ancestor: string, candidate: string): boolean {
  const rel = path.relative(ancestor, candidate);
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

/**
 * Deduplicates paths and removes child paths whose ancestor directory is already included,
 * preventing double-counting and redundant deletion errors.
 */
export function filterNestedPaths(paths: string[]): string[] {
  const unique = Array.from(new Set(paths.map((p) => path.resolve(p))));
  unique.sort((a, b) => a.length - b.length);

  const kept: string[] = [];
  for (const candidate of unique) {
    if (kept.some((ancestor) => isSameOrChildPath(ancestor, candidate))) {
      continue;
    }
    kept.push(candidate);
  }
  return kept;
}

function isInsideMacTrash(targetPath: string): boolean {
  if (getPlatform() !== 'darwin') return false;
  const macTrashRoot = path.resolve(path.join(os.homedir(), '.Trash'));
  const rel = path.relative(macTrashRoot, path.resolve(targetPath));
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}

/**
 * Safely deletes paths via system Trash (default) or permanent removal.
 * Strictly blocks any protected system or root user path.
 */
export async function executeCleanup(
  paths: string[],
  mode: DeleteMode,
  trashHandler: TrashHandler
): Promise<CleanExecutionResult> {
  let freedBytes = 0;
  let deletedCount = 0;
  const failed: Array<{ path: string; error: string }> = [];

  // Deduplicate and remove nested child paths when an ancestor is also selected
  const uniquePaths = filterNestedPaths(paths);

  for (const target of uniquePaths) {
    if (isProtectedPath(target)) {
      failed.push({ path: target, error: '受系统安全策略保护，禁止删除该路径' });
      continue;
    }

    try {
      const st = await fs.promises.lstat(target);
      const size = st.isDirectory() ? await computePathSize(target) : st.size;

      // On macOS, shell.trashItem fails for items already inside ~/.Trash; remove them directly.
      const shouldPermanentDelete = mode === 'permanent' || isInsideMacTrash(target);
      if (shouldPermanentDelete) {
        await fs.promises.rm(target, { recursive: true, force: true });
      } else {
        await trashHandler(target);
      }

      freedBytes += size;
      deletedCount += 1;
    } catch (err) {
      failed.push({
        path: target,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    mode,
    freedBytes,
    deletedCount,
    failed,
    timestamp: Date.now(),
  };
}
