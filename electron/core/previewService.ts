import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  FilePreviewInfo,
  PreviewKind,
  ThumbnailCachePruneResult,
  ThumbnailCacheStats,
} from './types';
import { getPlatform } from './platform';

const execFileAsync = promisify(execFile);

const MAX_TEXT_PREVIEW_BYTES = 64 * 1024;

const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.ico',
  '.avif',
]);

const HEIC_EXTS = new Set(['.heic', '.heif', '.tiff', '.tif']);

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi', '.ogv']);

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.aac', '.opus']);

const TEXT_EXTS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.swift',
  '.kt',
  '.rb',
  '.php',
  '.html',
  '.css',
  '.scss',
  '.less',
  '.yml',
  '.yaml',
  '.toml',
  '.xml',
  '.csv',
  '.sql',
  '.sh',
  '.zsh',
  '.bash',
  '.log',
  '.ini',
  '.conf',
  '.env',
]);

export function buildMediaUrl(filePath: string): string {
  return `tidydisk-media://local?path=${encodeURIComponent(path.resolve(filePath))}`;
}

export function buildThumbUrl(filePath: string, size = 320): string {
  return `tidydisk-media://thumb?path=${encodeURIComponent(path.resolve(filePath))}&size=${size}`;
}

const inFlightThumbs = new Map<string, Promise<string | null>>();
let activeThumbWorkers = 0;
const thumbQueue: Array<() => void> = [];
const MAX_CONCURRENT_THUMBS = 5;

function acquireThumbSlot(): Promise<void> {
  if (activeThumbWorkers < MAX_CONCURRENT_THUMBS) {
    activeThumbWorkers += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    thumbQueue.push(() => {
      activeThumbWorkers += 1;
      resolve();
    });
  });
}

function releaseThumbSlot(): void {
  activeThumbWorkers = Math.max(0, activeThumbWorkers - 1);
  const next = thumbQueue.shift();
  if (next) next();
}

const SIPS_COMPATIBLE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.heic',
  '.heif',
  '.bmp',
  '.tiff',
  '.tif',
  '.gif',
]);

const BROWSER_NATIVE_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.ico',
  '.avif',
]);

/**
 * Resolves or generates a cached lightweight thumbnail image on disk.
 * - macOS: uses `sips` for images/HEIC and `qlmanage -t` for videos & PDFs.
 * - Windows/Linux: returns original path for browser-native images (lazy-loaded by renderer).
 */
export async function getThumbnailFile(targetPath: string, size = 320): Promise<string | null> {
  const resolved = path.resolve(targetPath);
  const ext = path.extname(resolved).toLowerCase();
  const clampedSize = Math.max(64, Math.min(640, Math.round(size)));

  let st: fs.Stats;
  try {
    st = await fs.promises.lstat(resolved);
    if (st.isDirectory()) return null;
  } catch {
    return null;
  }

  // SVG / ICO are already tiny vector/icon files
  if (ext === '.svg' || ext === '.ico') {
    return resolved;
  }

  const platform = getPlatform();
  if (platform !== 'darwin') {
    return BROWSER_NATIVE_IMAGE_EXTS.has(ext) ? resolved : null;
  }

  const cacheDir = path.join(os.tmpdir(), 'tidydisk-thumb-cache');
  const key = crypto
    .createHash('sha1')
    .update(`${resolved}:${st.mtimeMs}:${clampedSize}`)
    .digest('hex');

  const isVideoOrPdf = VIDEO_EXTS.has(ext) || ext === '.pdf';
  const outExt = isVideoOrPdf ? '.png' : '.jpg';
  const cachedPath = path.join(cacheDir, `${key}${outExt}`);

  if (fs.existsSync(cachedPath)) {
    const now = new Date();
    void fs.promises.utimes(cachedPath, now, now).catch(() => {});
    return cachedPath;
  }

  const existingJob = inFlightThumbs.get(key);
  if (existingJob) return existingJob;

  const job = (async (): Promise<string | null> => {
    await acquireThumbSlot();
    try {
      await fs.promises.mkdir(cacheDir, { recursive: true });
      if (fs.existsSync(cachedPath)) return cachedPath;

      if (SIPS_COMPATIBLE_EXTS.has(ext)) {
        await execFileAsync(
          'sips',
          [
            '-s',
            'format',
            'jpeg',
            '-s',
            'formatOptions',
            '72',
            '-Z',
            String(clampedSize),
            resolved,
            '--out',
            cachedPath,
          ],
          { timeout: 6000 }
        );
        return fs.existsSync(cachedPath) ? cachedPath : null;
      }

      if (isVideoOrPdf || ext === '.webp' || ext === '.psd') {
        const tmpDir = await fs.promises.mkdtemp(path.join(cacheDir, 'ql-'));
        try {
          await execFileAsync(
            'qlmanage',
            ['-t', '-s', String(clampedSize), '-o', tmpDir, resolved],
            { timeout: 8000 }
          );
          const generated = (await fs.promises.readdir(tmpDir)).find((f) =>
            f.toLowerCase().endsWith('.png')
          );
          if (generated) {
            await fs.promises.rename(path.join(tmpDir, generated), cachedPath);
            return cachedPath;
          }
        } finally {
          await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      }

      return BROWSER_NATIVE_IMAGE_EXTS.has(ext) ? resolved : null;
    } catch {
      return BROWSER_NATIVE_IMAGE_EXTS.has(ext) ? resolved : null;
    } finally {
      releaseThumbSlot();
      inFlightThumbs.delete(key);
    }
  })();

  inFlightThumbs.set(key, job);
  return job;
}

export function classifyPreviewKind(filePath: string): PreviewKind {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTS.has(ext) || HEIC_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXTS.has(ext)) return 'text';
  return 'unsupported';
}

/**
 * On macOS, converts Apple HEIC/HEIF/TIFF images to a cached JPEG preview via built-in `sips`.
 */
async function convertMacImageToJpeg(filePath: string, mtimeMs: number): Promise<string | null> {
  if (getPlatform() !== 'darwin') return null;
  try {
    const cacheDir = path.join(os.tmpdir(), 'tidydisk-preview-cache');
    await fs.promises.mkdir(cacheDir, { recursive: true });
    const hash = crypto
      .createHash('sha1')
      .update(`${filePath}:${mtimeMs}`)
      .digest('hex');
    const outPath = path.join(cacheDir, `${hash}.jpg`);

    if (fs.existsSync(outPath)) {
      const now = new Date();
      void fs.promises.utimes(outPath, now, now).catch(() => {});
      return outPath;
    }

    await execFileAsync(
      'sips',
      ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '1600', filePath, '--out', outPath],
      { timeout: 8000 }
    );
    return fs.existsSync(outPath) ? outPath : null;
  } catch {
    return null;
  }
}

async function readTextHead(
  filePath: string,
  size: number
): Promise<{ textContent: string; truncated: boolean }> {
  const bytesToRead = Math.min(size, MAX_TEXT_PREVIEW_BYTES);
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytesToRead);
    const { bytesRead } = await fh.read(buf, 0, bytesToRead, 0);
    return {
      textContent: buf.subarray(0, bytesRead).toString('utf-8'),
      truncated: size > MAX_TEXT_PREVIEW_BYTES,
    };
  } finally {
    await fh.close();
  }
}

export async function getFilePreview(targetPath: string): Promise<FilePreviewInfo> {
  const resolved = path.resolve(targetPath);
  const name = path.basename(resolved);
  const ext = path.extname(name).toLowerCase();

  try {
    const st = await fs.promises.lstat(resolved);
    if (st.isDirectory()) {
      return {
        path: resolved,
        name,
        extension: '',
        size: 0,
        modifiedAt: st.mtimeMs,
        kind: 'unsupported',
        error: '文件夹暂不支持直接内容预览，请在访达或资源管理器中打开',
      };
    }

    const kind = classifyPreviewKind(resolved);

    if (kind === 'image') {
      if (HEIC_EXTS.has(ext)) {
        const converted = await convertMacImageToJpeg(resolved, st.mtimeMs);
        if (converted) {
          return {
            path: resolved,
            name,
            extension: ext,
            size: st.size,
            modifiedAt: st.mtimeMs,
            kind: 'image',
            mediaUrl: buildMediaUrl(converted),
            convertedFrom: ext,
          };
        }
        return {
          path: resolved,
          name,
          extension: ext,
          size: st.size,
          modifiedAt: st.mtimeMs,
          kind: 'unsupported',
          error: `当前平台暂不支持直接解码 ${ext.toUpperCase()} 格式，可点击右上角用系统默认应用查看`,
        };
      }

      return {
        path: resolved,
        name,
        extension: ext,
        size: st.size,
        modifiedAt: st.mtimeMs,
        kind: 'image',
        mediaUrl: buildMediaUrl(resolved),
      };
    }

    if (kind === 'video' || kind === 'audio' || kind === 'pdf') {
      return {
        path: resolved,
        name,
        extension: ext,
        size: st.size,
        modifiedAt: st.mtimeMs,
        kind,
        mediaUrl: buildMediaUrl(resolved),
      };
    }

    if (kind === 'text') {
      const { textContent, truncated } = await readTextHead(resolved, st.size);
      return {
        path: resolved,
        name,
        extension: ext,
        size: st.size,
        modifiedAt: st.mtimeMs,
        kind: 'text',
        textContent,
        truncated,
      };
    }

    return {
      path: resolved,
      name,
      extension: ext,
      size: st.size,
      modifiedAt: st.mtimeMs,
      kind: 'unsupported',
    };
  } catch (err) {
    return {
      path: resolved,
      name,
      extension: ext,
      size: 0,
      modifiedAt: 0,
      kind: 'unsupported',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

interface CachedFileEntry {
  path: string;
  size: number;
  mtimeMs: number;
}

export function getThumbnailCacheDirs(baseDir: string = os.tmpdir()): string[] {
  return [
    path.join(baseDir, 'tidydisk-thumb-cache'),
    path.join(baseDir, 'tidydisk-preview-cache'),
  ];
}

async function collectCacheFiles(cacheDirs: string[]): Promise<CachedFileEntry[]> {
  const files: CachedFileEntry[] = [];

  for (const dir of cacheDirs) {
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const batchSize = 32;
    for (let i = 0; i < dirents.length; i += batchSize) {
      const batch = dirents.slice(i, i + batchSize);
      const stats = await Promise.all(
        batch.map(async (dirent): Promise<CachedFileEntry | null> => {
          if (!dirent.isFile() || dirent.isSymbolicLink()) return null;
          const fullPath = path.join(dir, dirent.name);
          try {
            const st = await fs.promises.lstat(fullPath);
            if (!st.isFile() || st.isSymbolicLink()) return null;
            return { path: fullPath, size: st.size, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
      );
      for (const entry of stats) {
        if (entry) files.push(entry);
      }
    }
  }

  return files;
}

/**
 * Returns total bytes and file count across TidyDisk thumbnail and preview caches.
 */
export async function getThumbnailCacheStats(
  cacheDirs: string[] = getThumbnailCacheDirs()
): Promise<ThumbnailCacheStats> {
  const files = await collectCacheFiles(cacheDirs);
  let totalBytes = 0;
  for (const file of files) {
    totalBytes += file.size;
  }
  return {
    totalBytes,
    fileCount: files.length,
  };
}

/**
 * Prunes thumbnail/preview caches using LRU (oldest `mtimeMs` first) beyond age or size caps.
 */
export async function pruneThumbnailCache(
  maxBytes = 150 * 1024 * 1024,
  maxAgeDays = 14,
  cacheDirs: string[] = getThumbnailCacheDirs()
): Promise<ThumbnailCachePruneResult> {
  const files = await collectCacheFiles(cacheDirs);
  if (files.length === 0) {
    return { removedFiles: 0, freedBytes: 0 };
  }

  // Sort oldest first so expired and LRU files are pruned cleanly
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);

  const now = Date.now();
  const ageCutoff = maxAgeDays >= 0 ? now - maxAgeDays * 24 * 60 * 60 * 1000 : -Infinity;
  let removedFiles = 0;
  let freedBytes = 0;
  const remaining: CachedFileEntry[] = [];

  for (const file of files) {
    if (file.mtimeMs < ageCutoff) {
      try {
        await fs.promises.unlink(file.path);
        removedFiles += 1;
        freedBytes += file.size;
      } catch {
        // Ignore race conditions if already deleted
      }
    } else {
      remaining.push(file);
    }
  }

  const effectiveMaxBytes = Math.max(0, maxBytes);
  let remainingBytes = remaining.reduce((sum, f) => sum + f.size, 0);

  for (const file of remaining) {
    if (remainingBytes <= effectiveMaxBytes) break;
    try {
      await fs.promises.unlink(file.path);
      removedFiles += 1;
      freedBytes += file.size;
      remainingBytes -= file.size;
    } catch {
      // Ignore transient deletion failures
    }
  }

  return { removedFiles, freedBytes };
}

/**
 * Clears all cached thumbnail and preview files from disk.
 */
export async function clearThumbnailCache(
  cacheDirs: string[] = getThumbnailCacheDirs()
): Promise<ThumbnailCachePruneResult> {
  const files = await collectCacheFiles(cacheDirs);
  let removedFiles = 0;
  let freedBytes = 0;

  for (const file of files) {
    try {
      await fs.promises.unlink(file.path);
      removedFiles += 1;
      freedBytes += file.size;
    } catch {
      // Ignore transient errors
    }
  }

  return { removedFiles, freedBytes };
}
