import fs from 'fs';
import os from 'os';
import path from 'path';
import { MediaItem, MediaScanQuery, MediaScanResult } from './types';

const MEDIA_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.bmp',
  '.tiff',
  '.tif',
  '.avif',
  '.svg',
  '.raw',
  '.dng',
]);

const MEDIA_VIDEO_EXTS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.mkv',
  '.avi',
  '.webm',
  '.flv',
  '.wmv',
]);

const SKIP_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  '.Trash',
  '$Recycle.Bin',
  'System Volume Information',
  '.cache',
  '.npm',
  '.cargo',
  '.gradle',
  '.venv',
  '__pycache__',
  'DerivedData',
  'Caches',
]);

const HOME_TOP_SKIP_DIRS = new Set([
  'Library',
  'AppData',
  'Applications',
  'Public',
  '.Trash',
]);

const DEFAULT_MAX_ITEMS = 6000;
const MAX_VISITED_DIRS = 20000;

function toYearMonth(mtimeMs: number): string {
  const d = new Date(mtimeMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function resolveScanRoots(query: MediaScanQuery): Array<{ dir: string; label: string }> {
  const home = os.homedir();

  if (query.scope === 'custom' && query.customDir) {
    const resolved = path.resolve(query.customDir);
    return fs.existsSync(resolved)
      ? [{ dir: resolved, label: path.basename(resolved) || resolved }]
      : [];
  }

  if (query.scope === 'home') {
    return [{ dir: path.resolve(home), label: '用户主目录' }];
  }

  const candidates: Array<{ dir: string; label: string }> = [
    { dir: path.join(home, 'Pictures'), label: '图片 (Pictures)' },
    { dir: path.join(home, 'Movies'), label: '影片 (Movies)' },
    { dir: path.join(home, 'Videos'), label: '视频 (Videos)' },
    { dir: path.join(home, 'Downloads'), label: '下载 (Downloads)' },
    { dir: path.join(home, 'Desktop'), label: '桌面 (Desktop)' },
    { dir: path.join(home, 'Documents'), label: '文稿 (Documents)' },
  ];

  const seen = new Set<string>();
  const roots: Array<{ dir: string; label: string }> = [];
  for (const c of candidates) {
    const resolved = path.resolve(c.dir);
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(resolved)) {
      roots.push({ dir: resolved, label: c.label });
    }
  }
  return roots;
}

/**
 * Cross-directory flat media collector for images & videos.
 * Intelligently descends only into `originals/` inside macOS `.photoslibrary` bundles
 * (when included) so internal Apple thumbnail/derivative caches never pollute results.
 */
export async function scanMedia(query: MediaScanQuery): Promise<MediaScanResult> {
  const start = Date.now();
  const roots = resolveScanRoots(query);
  const includePhotosLibrary = query.scope !== 'common-no-photos';
  const typeFilter = query.mediaType || 'all';
  const minSizeBytes = Math.max(0, query.minSizeBytes || 0);
  const maxItems = Math.max(100, Math.min(20000, query.maxItems || DEFAULT_MAX_ITEMS));
  const homeResolved = path.resolve(os.homedir());

  const items: MediaItem[] = [];
  let imageCount = 0;
  let imageBytes = 0;
  let videoCount = 0;
  let videoBytes = 0;
  let visitedDirs = 0;
  let truncated = false;

  const queue: Array<{ dir: string; label: string; isHomeRoot: boolean }> = roots.map((r) => ({
    dir: r.dir,
    label: r.label,
    isHomeRoot: query.scope === 'home' && r.dir === homeResolved,
  }));

  while (queue.length > 0) {
    if (items.length >= maxItems || visitedDirs >= MAX_VISITED_DIRS) {
      truncated = true;
      break;
    }

    const batch = queue.splice(0, 12);
    await Promise.all(
      batch.map(async ({ dir, label, isHomeRoot }) => {
        visitedDirs += 1;
        let dirents: fs.Dirent[];
        try {
          dirents = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }

        for (const dirent of dirents) {
          if (items.length >= maxItems) {
            truncated = true;
            return;
          }
          if (dirent.isSymbolicLink()) continue;
          if (dirent.name.startsWith('.')) continue;

          const fullPath = path.join(dir, dirent.name);

          if (dirent.isDirectory()) {
            const lowerName = dirent.name.toLowerCase();

            // Skip macOS application bundles (.app) and system/dev noise dirs
            if (lowerName.endsWith('.app') || SKIP_DIR_NAMES.has(dirent.name)) {
              continue;
            }
            if (isHomeRoot && HOME_TOP_SKIP_DIRS.has(dirent.name)) {
              continue;
            }

            // Smart handling of macOS Photos Library bundles
            if (lowerName.endsWith('.photoslibrary')) {
              if (!includePhotosLibrary) continue;
              const originalsDir = path.join(fullPath, 'originals');
              if (fs.existsSync(originalsDir)) {
                queue.push({ dir: originalsDir, label: '系统照片图库', isHomeRoot: false });
              }
              continue;
            }

            queue.push({ dir: fullPath, label, isHomeRoot: false });
            continue;
          }

          const ext = path.extname(dirent.name).toLowerCase();
          const isImage = MEDIA_IMAGE_EXTS.has(ext);
          const isVideo = !isImage && MEDIA_VIDEO_EXTS.has(ext);
          if (!isImage && !isVideo) continue;

          const mediaType: 'image' | 'video' = isImage ? 'image' : 'video';
          if (typeFilter !== 'all' && typeFilter !== mediaType) continue;

          try {
            const st = await fs.promises.lstat(fullPath);
            if (st.isSymbolicLink() || st.isDirectory()) continue;
            if (st.size < minSizeBytes) continue;

            if (mediaType === 'image') {
              imageCount += 1;
              imageBytes += st.size;
            } else {
              videoCount += 1;
              videoBytes += st.size;
            }

            items.push({
              name: dirent.name,
              path: fullPath,
              parentDir: dir,
              sourceLabel: label,
              mediaType,
              extension: ext,
              size: st.size,
              modifiedAt: st.mtimeMs,
              yearMonth: toYearMonth(st.mtimeMs),
            });
          } catch {
            // Skip unreadable file
          }
        }
      })
    );
  }

  // Default sort: newest first
  items.sort((a, b) => b.modifiedAt - a.modifiedAt);

  return {
    scope: query.scope,
    scannedRoots: roots.map((r) => r.dir),
    items,
    imageCount,
    imageBytes,
    videoCount,
    videoBytes,
    truncated,
    durationMs: Date.now() - start,
  };
}
