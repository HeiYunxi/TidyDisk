import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  FileCategory,
  FileSearchItem,
  FileSearchQuery,
  FileSearchResult,
} from './types';
import { classifyExtension } from './analyzerService';
import { getPlatform } from './platform';

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_RESULTS = 200;
const MAX_VISITED_ENTRIES = 120000;
const DEFAULT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.Trash',
  '$Recycle.Bin',
  'System Volume Information',
  'Library',
]);

function escapeRegex(str: string): string {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

interface ParsedMatcher {
  tokens: string[];
  regexes: RegExp[];
  primaryToken: string;
}

function buildMatcher(keyword: string): ParsedMatcher {
  const rawTokens = keyword
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const regexes = rawTokens.map((token) => {
    if (token.includes('*')) {
      const pattern = token
        .split('*')
        .map(escapeRegex)
        .join('.*');
      return new RegExp(pattern, 'i');
    }
    return new RegExp(escapeRegex(token), 'i');
  });

  // Pick longest non-wildcard token for Spotlight narrowing
  const plainTokens = rawTokens
    .map((t) => t.replace(/\*/g, ''))
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length);

  return {
    tokens: rawTokens.map((t) => t.toLowerCase()),
    regexes,
    primaryToken: plainTokens[0] || '',
  };
}

function computeRelevanceScore(name: string, matcher: ParsedMatcher): number {
  if (matcher.tokens.length === 0) return 1;
  const lower = name.toLowerCase();
  const fullQuery = matcher.tokens.join(' ');

  if (lower === fullQuery) return 100;
  if (lower.startsWith(fullQuery)) return 85;
  if (lower.includes(fullQuery)) return 70;

  let score = 40;
  for (const token of matcher.tokens) {
    const clean = token.replace(/\*/g, '');
    if (!clean) continue;
    if (lower.startsWith(clean)) score += 12;
    else if (lower.includes(clean)) score += 6;
  }
  return score;
}

function matchesAllCriteria(
  name: string,
  isDirectory: boolean,
  size: number,
  modifiedAt: number,
  category: FileCategory,
  matcher: ParsedMatcher,
  query: FileSearchQuery,
  minModifiedMs: number
): boolean {
  for (const re of matcher.regexes) {
    if (!re.test(name)) return false;
  }

  const catFilter = query.category || 'all';
  if (catFilter === 'folder') {
    if (!isDirectory) return false;
  } else if (catFilter !== 'all') {
    if (isDirectory || category !== catFilter) return false;
  }

  if (query.minSizeBytes && query.minSizeBytes > 0) {
    if (isDirectory || size < query.minSizeBytes) return false;
  }

  if (minModifiedMs > 0 && modifiedAt < minModifiedMs) {
    return false;
  }

  return true;
}

function sortResults(items: FileSearchItem[], sortBy: FileSearchQuery['sortBy']): void {
  if (sortBy === 'size') {
    items.sort((a, b) => b.size - a.size || b.modifiedAt - a.modifiedAt);
  } else if (sortBy === 'modified') {
    items.sort((a, b) => b.modifiedAt - a.modifiedAt || b.score - a.score);
  } else {
    items.sort((a, b) => b.score - a.score || b.modifiedAt - a.modifiedAt);
  }
}

/**
 * Fast macOS Spotlight (`mdfind`) filename search.
 * Returns null if Spotlight is unavailable or returns no hits (triggering traversal fallback).
 */
async function trySpotlightSearch(
  resolvedRoot: string,
  matcher: ParsedMatcher,
  query: FileSearchQuery,
  minModifiedMs: number,
  maxResults: number
): Promise<{ items: FileSearchItem[]; scannedCount: number; truncated: boolean } | null> {
  if (!matcher.primaryToken || matcher.primaryToken.length < 2) return null;

  // Escape quotes/backslashes for Spotlight query predicate
  const escaped = matcher.primaryToken.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const predicate = `kMDItemFSName == "*${escaped}*"cd`;

  try {
    const { stdout } = await execFileAsync(
      'mdfind',
      ['-onlyin', resolvedRoot, predicate],
      { timeout: 3500, maxBuffer: 8 * 1024 * 1024 }
    );

    const lines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return null;

    const items: FileSearchItem[] = [];
    const maxCandidates = Math.min(lines.length, 1500);
    const includeHidden = Boolean(query.includeHidden);
    const includeNodeModules = Boolean(query.includeNodeModules);

    const batchSize = 32;
    for (let i = 0; i < maxCandidates; i += batchSize) {
      const slice = lines.slice(i, i + batchSize);
      const checked = await Promise.all(
        slice.map(async (fullPath): Promise<FileSearchItem | null> => {
          const rel = path.relative(resolvedRoot, fullPath);
          if (!rel || rel.startsWith('..')) return null;

          const segments = rel.split(path.sep);
          if (!includeHidden && segments.some((s) => s.startsWith('.'))) return null;
          if (!includeNodeModules && segments.includes('node_modules')) return null;

          const name = path.basename(fullPath);
          try {
            const st = await fs.promises.lstat(fullPath);
            if (st.isSymbolicLink()) return null;
            const isDir = st.isDirectory();
            const category = isDir ? 'other' : classifyExtension(name);
            const size = isDir ? 0 : st.size;

            if (
              !matchesAllCriteria(
                name,
                isDir,
                size,
                st.mtimeMs,
                category,
                matcher,
                query,
                minModifiedMs
              )
            ) {
              return null;
            }

            return {
              name,
              path: fullPath,
              parentDir: path.dirname(fullPath),
              size,
              isDirectory: isDir,
              extension: isDir ? '' : path.extname(name).toLowerCase(),
              category,
              modifiedAt: st.mtimeMs,
              score: computeRelevanceScore(name, matcher),
            };
          } catch {
            return null;
          }
        })
      );

      for (const item of checked) {
        if (item) items.push(item);
      }
      if (items.length >= maxResults * 2) break;
    }

    sortResults(items, query.sortBy);
    const truncated = lines.length > maxCandidates || items.length > maxResults;
    return {
      items: items.slice(0, maxResults),
      scannedCount: maxCandidates,
      truncated,
    };
  } catch {
    return null;
  }
}

/**
 * Cross-platform high-speed bounded async BFS directory search.
 */
async function traversalSearch(
  resolvedRoot: string,
  matcher: ParsedMatcher,
  query: FileSearchQuery,
  minModifiedMs: number,
  maxResults: number
): Promise<{ items: FileSearchItem[]; scannedCount: number; truncated: boolean }> {
  const items: FileSearchItem[] = [];
  const queue: string[] = [resolvedRoot];
  const includeHidden = Boolean(query.includeHidden);
  const includeNodeModules = Boolean(query.includeNodeModules);
  const isHomeRoot = path.resolve(resolvedRoot) === path.resolve(process.env.HOME || '');

  let scannedCount = 0;
  let truncated = false;

  while (queue.length > 0) {
    if (scannedCount >= MAX_VISITED_ENTRIES || items.length >= maxResults * 2) {
      truncated = true;
      break;
    }

    const dirBatch = queue.splice(0, 12);
    await Promise.all(
      dirBatch.map(async (dir) => {
        let dirents: fs.Dirent[];
        try {
          dirents = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }

        for (const dirent of dirents) {
          if (scannedCount >= MAX_VISITED_ENTRIES) {
            truncated = true;
            return;
          }
          if (dirent.isSymbolicLink()) continue;
          if (!includeHidden && dirent.name.startsWith('.')) continue;

          const isDir = dirent.isDirectory();
          const fullPath = path.join(dir, dirent.name);
          scannedCount += 1;

          if (isDir) {
            const shouldSkip =
              (!includeNodeModules && dirent.name === 'node_modules') ||
              dirent.name === '.git' ||
              dirent.name === '.Trash' ||
              dirent.name === '$Recycle.Bin' ||
              dirent.name === 'System Volume Information' ||
              (isHomeRoot && dir === resolvedRoot && !includeHidden && DEFAULT_SKIP_DIRS.has(dirent.name));

            if (!shouldSkip) {
              queue.push(fullPath);
            }
          }

          // Fast pre-check by filename before paying lstat syscall
          let nameMatch = true;
          for (const re of matcher.regexes) {
            if (!re.test(dirent.name)) {
              nameMatch = false;
              break;
            }
          }
          if (!nameMatch) continue;

          const catFilter = query.category || 'all';
          const category = isDir ? 'other' : classifyExtension(dirent.name);
          if (catFilter === 'folder' && !isDir) continue;
          if (catFilter !== 'all' && catFilter !== 'folder' && (isDir || category !== catFilter)) {
            continue;
          }

          try {
            const st = await fs.promises.lstat(fullPath);
            const size = isDir ? 0 : st.size;
            if (
              !matchesAllCriteria(
                dirent.name,
                isDir,
                size,
                st.mtimeMs,
                category,
                matcher,
                query,
                minModifiedMs
              )
            ) {
              continue;
            }

            items.push({
              name: dirent.name,
              path: fullPath,
              parentDir: dir,
              size,
              isDirectory: isDir,
              extension: isDir ? '' : path.extname(dirent.name).toLowerCase(),
              category,
              modifiedAt: st.mtimeMs,
              score: computeRelevanceScore(dirent.name, matcher),
            });
          } catch {
            // Skip inaccessible file
          }
        }
      })
    );
  }

  sortResults(items, query.sortBy);
  if (items.length > maxResults) {
    truncated = true;
  }

  return {
    items: items.slice(0, maxResults),
    scannedCount,
    truncated,
  };
}

export async function searchFiles(query: FileSearchQuery): Promise<FileSearchResult> {
  const start = Date.now();
  const resolvedRoot = path.resolve(query.rootPath);
  const maxResults = Math.max(10, Math.min(500, query.maxResults || DEFAULT_MAX_RESULTS));
  const minModifiedMs =
    query.modifiedWithinDays && query.modifiedWithinDays > 0
      ? Date.now() - query.modifiedWithinDays * 24 * 60 * 60 * 1000
      : 0;

  const matcher = buildMatcher(query.keyword || '');

  // Use native macOS Spotlight index when eligible for instant results
  const canUseSpotlight =
    getPlatform() === 'darwin' &&
    query.useSpotlight !== false &&
    !query.includeHidden &&
    !query.includeNodeModules &&
    matcher.primaryToken.length >= 2;

  if (canUseSpotlight) {
    const spotlightRes = await trySpotlightSearch(
      resolvedRoot,
      matcher,
      query,
      minModifiedMs,
      maxResults
    );
    if (spotlightRes && spotlightRes.items.length > 0) {
      return {
        rootPath: resolvedRoot,
        keyword: query.keyword,
        engine: 'spotlight',
        items: spotlightRes.items,
        totalMatched: spotlightRes.items.length,
        scannedCount: spotlightRes.scannedCount,
        truncated: spotlightRes.truncated,
        durationMs: Date.now() - start,
      };
    }
  }

  const walkRes = await traversalSearch(
    resolvedRoot,
    matcher,
    query,
    minModifiedMs,
    maxResults
  );

  return {
    rootPath: resolvedRoot,
    keyword: query.keyword,
    engine: 'traversal',
    items: walkRes.items,
    totalMatched: walkRes.items.length,
    scannedCount: walkRes.scannedCount,
    truncated: walkRes.truncated,
    durationMs: Date.now() - start,
  };
}
