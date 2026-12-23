import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DuplicateFileEntry, DuplicateGroup, DuplicateScanResult } from './types';

const PARTIAL_HASH_BYTES = 8192; // First 8KB + Last 8KB

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.Trash',
  '$Recycle.Bin',
  'System Volume Information',
]);

async function computePartialHash(filePath: string, size: number): Promise<string> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const headSize = Math.min(PARTIAL_HASH_BYTES, size);
    const headBuf = Buffer.allocUnsafe(headSize);
    await fh.read(headBuf, 0, headSize, 0);
    hash.update(headBuf);

    if (size > PARTIAL_HASH_BYTES * 2) {
      const tailBuf = Buffer.allocUnsafe(PARTIAL_HASH_BYTES);
      await fh.read(tailBuf, 0, PARTIAL_HASH_BYTES, size - PARTIAL_HASH_BYTES);
      hash.update(tailBuf);
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

async function computeFullHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 128 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Czkawka-inspired 3-stage duplicate file finder + bottom-up empty folder detector.
 * Stage 1: Group by exact byte size
 * Stage 2: Partial SHA-256 (first 8KB + last 8KB)
 * Stage 3: Full streaming SHA-256
 */
export async function scanDuplicatesAndEmptyFolders(
  rootPath: string,
  options?: { minSizeBytes?: number; ignoreHidden?: boolean }
): Promise<DuplicateScanResult> {
  const start = Date.now();
  const resolved = path.resolve(rootPath);
  const minSizeBytes = options?.minSizeBytes ?? 1024; // Default skip tiny < 1KB files
  const ignoreHidden = options?.ignoreHidden ?? true;

  const bySize = new Map<number, DuplicateFileEntry[]>();
  const emptyFolders: string[] = [];
  let scannedFiles = 0;

  async function walk(dir: string, isRoot: boolean): Promise<boolean> {
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return false; // Treat unreadable as non-empty for safety
    }

    let isEmpty = true;

    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) {
        isEmpty = false;
        continue;
      }

      if (dirent.name === '.DS_Store' || dirent.name === 'Thumbs.db') {
        // OS metadata files don't count as real user content for duplicate hashing,
        // but we still treat a folder containing them as non-empty unless truly empty.
        isEmpty = false;
        continue;
      }

      if (ignoreHidden && dirent.name.startsWith('.')) {
        isEmpty = false;
        continue;
      }

      const fullPath = path.join(dir, dirent.name);

      if (dirent.isDirectory()) {
        if (SKIP_DIRS.has(dirent.name)) {
          isEmpty = false;
          continue;
        }
        const childEmpty = await walk(fullPath, false);
        if (!childEmpty) {
          isEmpty = false;
        }
      } else {
        isEmpty = false;
        try {
          const st = await fs.promises.lstat(fullPath);
          scannedFiles += 1;
          if (st.size >= minSizeBytes) {
            const list = bySize.get(st.size) || [];
            list.push({
              path: fullPath,
              name: dirent.name,
              dir,
              size: st.size,
              modifiedAt: st.mtimeMs,
            });
            bySize.set(st.size, list);
          }
        } catch {
          // Ignore unreadable
        }
      }
    }

    if (isEmpty && !isRoot) {
      emptyFolders.push(dir);
    }
    return isEmpty;
  }

  await walk(resolved, true);

  // Stage 2: Partial hash on same-size groups
  const byPartialHash = new Map<string, DuplicateFileEntry[]>();
  for (const [size, files] of bySize.entries()) {
    if (files.length < 2) continue;

    const hashed = await Promise.all(
      files.map(async (file) => {
        try {
          const pHash = await computePartialHash(file.path, size);
          return { key: `${size}:${pHash}`, file };
        } catch {
          return null;
        }
      })
    );

    for (const item of hashed) {
      if (!item) continue;
      const list = byPartialHash.get(item.key) || [];
      list.push(item.file);
      byPartialHash.set(item.key, list);
    }
  }

  // Stage 3: Full SHA-256 hash on partial-hash collisions
  const byFullHash = new Map<string, DuplicateFileEntry[]>();
  for (const [, files] of byPartialHash.entries()) {
    if (files.length < 2) continue;

    const hashed = await Promise.all(
      files.map(async (file) => {
        try {
          const fullHash = await computeFullHash(file.path);
          return { fullHash, file };
        } catch {
          return null;
        }
      })
    );

    for (const item of hashed) {
      if (!item) continue;
      const list = byFullHash.get(item.fullHash) || [];
      list.push(item.file);
      byFullHash.set(item.fullHash, list);
    }
  }

  const groups: DuplicateGroup[] = [];
  let totalDuplicateFiles = 0;
  let totalWastedBytes = 0;

  for (const [hash, files] of byFullHash.entries()) {
    if (files.length < 2) continue;
    // Sort newest first by default
    files.sort((a, b) => b.modifiedAt - a.modifiedAt);
    const size = files[0].size;
    const wastedBytes = size * (files.length - 1);
    totalDuplicateFiles += files.length - 1;
    totalWastedBytes += wastedBytes;
    groups.push({
      hash,
      size,
      wastedBytes,
      files,
    });
  }

  groups.sort((a, b) => b.wastedBytes - a.wastedBytes);

  return {
    rootPath: resolved,
    totalGroups: groups.length,
    totalDuplicateFiles,
    totalWastedBytes,
    groups,
    emptyFolders,
    scannedFiles,
    durationMs: Date.now() - start,
  };
}
