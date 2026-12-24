import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const APP_ICON_MEMORY_CACHE_MAX = 300;
const ICON_SIZE_PX = 64;
const SIPS_TIMEOUT_MS = 5000;
const PLUTIL_TIMEOUT_MS = 3000;
const MIN_VALID_PNG_BYTES = 100;
const MAX_CONCURRENT_SIPS = 6;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const appIconMemoryCache = new Map<string, string | null>();
const inFlightMacExtractions = new Map<string, Promise<string | undefined>>();
const inFlightResolves = new Map<string, Promise<string | undefined>>();

let activeSipsWorkers = 0;
const sipsQueue: Array<() => void> = [];

function acquireSipsSlot(): Promise<void> {
  if (activeSipsWorkers < MAX_CONCURRENT_SIPS) {
    activeSipsWorkers += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    sipsQueue.push(() => {
      activeSipsWorkers += 1;
      resolve();
    });
  });
}

function releaseSipsSlot(): void {
  activeSipsWorkers = Math.max(0, activeSipsWorkers - 1);
  const next = sipsQueue.shift();
  if (next) next();
}

export function getAppIconDiskCacheDir(): string {
  return path.join(os.tmpdir(), 'tidydisk-app-icons');
}

export function clearAppIconMemoryCache(): void {
  appIconMemoryCache.clear();
}

function setMemoryCache(key: string, value: string | null): void {
  if (!appIconMemoryCache.has(key) && appIconMemoryCache.size >= APP_ICON_MEMORY_CACHE_MAX) {
    const oldestKey = appIconMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      appIconMemoryCache.delete(oldestKey);
    }
  }
  appIconMemoryCache.set(key, value);
}

function isValidPngBuffer(buf: Buffer): boolean {
  if (!buf || buf.length <= MIN_VALID_PNG_BYTES) return false;
  return buf.subarray(0, 8).equals(PNG_SIGNATURE);
}

async function readValidPngFile(filePath: string): Promise<Buffer | undefined> {
  try {
    const buf = await fs.promises.readFile(filePath);
    if (isValidPngBuffer(buf)) {
      return buf;
    }
    // Remove corrupt or truncated cache entry so it can be regenerated
    await fs.promises.unlink(filePath).catch(() => undefined);
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves a macOS `.app` bundle path from a plain application name by probing
 * standard system and user Applications directories.
 */
export function findMacAppBundlePath(appName: string): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  const clean = (appName || '').trim();
  if (
    !clean ||
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.includes('..') ||
    clean.includes('\0')
  ) {
    return undefined;
  }

  const bundleName = clean.toLowerCase().endsWith('.app') ? clean : `${clean}.app`;
  const candidates = [
    path.join(os.homedir(), 'Applications', bundleName),
    `/Applications/${bundleName}`,
    `/Applications/Utilities/${bundleName}`,
    `/System/Applications/${bundleName}`,
    `/System/Applications/Utilities/${bundleName}`,
    `/System/Library/CoreServices/${bundleName}`,
  ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore permission errors
    }
  }

  return undefined;
}

async function extractPlistStringValue(
  plistPath: string,
  key: string
): Promise<string | undefined> {
  if (process.platform !== 'darwin') return undefined;
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/plutil',
      ['-extract', key, 'raw', plistPath],
      { timeout: PLUTIL_TIMEOUT_MS, maxBuffer: 256 * 1024 }
    );
    const trimmed = stdout.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

async function resolveIconCandidateInResources(
  resourcesDir: string,
  rawIconName: string
): Promise<string | undefined> {
  const cleaned = rawIconName.trim();
  if (!cleaned || cleaned.includes('\0')) return undefined;

  const resolvedResourcesDir = path.resolve(resourcesDir);
  const candidates = cleaned.toLowerCase().endsWith('.icns')
    ? [cleaned]
    : [`${cleaned}.icns`, cleaned];

  for (const rel of candidates) {
    const fullPath = path.resolve(resolvedResourcesDir, rel);
    if (!fullPath.startsWith(resolvedResourcesDir + path.sep)) {
      continue;
    }
    try {
      const stat = await fs.promises.stat(fullPath);
      if (stat.isFile() && stat.size > 0) {
        return fullPath;
      }
    } catch {
      // Try next candidate
    }
  }

  return undefined;
}

/**
 * Locates the best `.icns` icon file inside a macOS `.app` bundle by consulting
 * `Contents/Info.plist` (`CFBundleIconFile`, then `CFBundleIconName`) and falling
 * back to scanning `Contents/Resources/` for `.icns` files.
 */
export async function resolveMacAppIcnsPath(
  appBundlePath: string
): Promise<string | undefined> {
  const bundlePath = (appBundlePath || '').trim();
  if (!bundlePath) return undefined;

  try {
    const bundleStat = await fs.promises.stat(bundlePath);
    if (!bundleStat.isDirectory()) return undefined;
  } catch {
    return undefined;
  }

  const resourcesDir = path.join(bundlePath, 'Contents', 'Resources');
  try {
    const resStat = await fs.promises.stat(resourcesDir);
    if (!resStat.isDirectory()) return undefined;
  } catch {
    return undefined;
  }

  const plistPath = path.join(bundlePath, 'Contents', 'Info.plist');
  const iconFileKey = await extractPlistStringValue(plistPath, 'CFBundleIconFile');
  if (iconFileKey) {
    const resolved = await resolveIconCandidateInResources(resourcesDir, iconFileKey);
    if (resolved) return resolved;
  }

  const iconNameKey = await extractPlistStringValue(plistPath, 'CFBundleIconName');
  if (iconNameKey && iconNameKey !== iconFileKey) {
    const resolved = await resolveIconCandidateInResources(resourcesDir, iconNameKey);
    if (resolved) return resolved;
  }

  // Fallback: scan Contents/Resources for .icns files
  try {
    const entries = await fs.promises.readdir(resourcesDir);
    const icnsCandidates: Array<{
      filePath: string;
      nameLower: string;
      preferred: boolean;
      size: number;
    }> = [];

    for (const entry of entries) {
      if (!entry.toLowerCase().endsWith('.icns')) continue;
      const fullPath = path.join(resourcesDir, entry);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (!stat.isFile() || stat.size <= 0) continue;
        const nameLower = entry.toLowerCase();
        const preferred = nameLower.includes('app') || nameLower.includes('icon');
        icnsCandidates.push({
          filePath: fullPath,
          nameLower,
          preferred,
          size: stat.size,
        });
      } catch {
        // Skip unreadable entries
      }
    }

    if (icnsCandidates.length === 0) {
      return undefined;
    }

    icnsCandidates.sort((a, b) => {
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      if (b.size !== a.size) return b.size - a.size;
      return a.nameLower.localeCompare(b.nameLower);
    });

    return icnsCandidates[0].filePath;
  } catch {
    return undefined;
  }
}

async function extractMacAppIconDataUrlImpl(
  appBundlePath: string
): Promise<string | undefined> {
  if (process.platform !== 'darwin') return undefined;

  const icnsPath = await resolveMacAppIcnsPath(appBundlePath);
  if (!icnsPath) return undefined;

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(icnsPath);
    if (!stat.isFile() || stat.size <= 0) return undefined;
  } catch {
    return undefined;
  }

  const hash = crypto
    .createHash('sha1')
    .update(`${icnsPath}:${stat.mtimeMs}:${stat.size}`)
    .digest('hex');

  const cacheDir = getAppIconDiskCacheDir();
  const cachePngPath = path.join(cacheDir, `${hash}.png`);

  const cachedBuf = await readValidPngFile(cachePngPath);
  if (cachedBuf) {
    return `data:image/png;base64,${cachedBuf.toString('base64')}`;
  }

  try {
    await fs.promises.mkdir(cacheDir, { recursive: true });
  } catch {
    return undefined;
  }

  const tmpPngPath = path.join(
    cacheDir,
    `${hash}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp.png`
  );

  await acquireSipsSlot();
  try {
    // Re-check disk cache in case another extraction populated it while waiting for a slot
    const recheckedBuf = await readValidPngFile(cachePngPath);
    if (recheckedBuf) {
      return `data:image/png;base64,${recheckedBuf.toString('base64')}`;
    }

    await execFileAsync(
      '/usr/bin/sips',
      ['-s', 'format', 'png', '-Z', String(ICON_SIZE_PX), icnsPath, '--out', tmpPngPath],
      { timeout: SIPS_TIMEOUT_MS, maxBuffer: 1024 * 1024 }
    );

    const pngBuf = await fs.promises.readFile(tmpPngPath);
    if (!isValidPngBuffer(pngBuf)) {
      await fs.promises.unlink(tmpPngPath).catch(() => undefined);
      return undefined;
    }

    await fs.promises.rename(tmpPngPath, cachePngPath).catch(async () => {
      await fs.promises.unlink(tmpPngPath).catch(() => undefined);
    });

    return `data:image/png;base64,${pngBuf.toString('base64')}`;
  } catch {
    await fs.promises.unlink(tmpPngPath).catch(() => undefined);
    return undefined;
  } finally {
    releaseSipsSlot();
  }
}

/**
 * Extracts a 64x64 PNG data URL for a macOS `.app` bundle via its `.icns` resource
 * and `/usr/bin/sips`, with persistent disk caching and in-flight deduplication.
 */
export function extractMacAppIconDataUrl(
  appBundlePath: string
): Promise<string | undefined> {
  if (process.platform !== 'darwin') {
    return Promise.resolve(undefined);
  }
  const bundlePath = (appBundlePath || '').trim();
  if (!bundlePath) {
    return Promise.resolve(undefined);
  }

  const existing = inFlightMacExtractions.get(bundlePath);
  if (existing) {
    return existing;
  }

  const promise = extractMacAppIconDataUrlImpl(bundlePath).finally(() => {
    inFlightMacExtractions.delete(bundlePath);
  });
  inFlightMacExtractions.set(bundlePath, promise);
  return promise;
}

export interface ResolveAppIconOptions {
  appPath?: string;
  appName?: string;
  platform?: NodeJS.Platform;
  windowsGetFileIcon?: (exePath: string) => Promise<string | undefined>;
}

/**
 * Cross-platform application icon resolver with in-memory caching (capped at 300)
 * and concurrent request deduplication.
 * - macOS (`darwin`): extracts real `.icns` icon via `sips` (avoids Electron's generic placeholder icon)
 * - Windows (`win32`): delegates `.exe` icon extraction to `windowsGetFileIcon`
 */
export function resolveAppIconDataUrl(
  options: ResolveAppIconOptions
): Promise<string | undefined> {
  const platform = options.platform ?? process.platform;
  if (platform !== 'darwin' && platform !== 'win32') {
    return Promise.resolve(undefined);
  }

  const normalizedPath = (options.appPath || '').trim();
  const normalizedName = (options.appName || '').trim();
  const rawKey = normalizedPath || (normalizedName ? `name:${normalizedName.toLowerCase()}` : '');
  if (!rawKey) {
    return Promise.resolve(undefined);
  }

  const cacheKey = `${platform}:${rawKey}`;
  if (appIconMemoryCache.has(cacheKey)) {
    return Promise.resolve(appIconMemoryCache.get(cacheKey) ?? undefined);
  }

  const inFlight = inFlightResolves.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const promise = (async (): Promise<string | undefined> => {
    let targetPath: string | undefined = normalizedPath || undefined;
    if (targetPath) {
      try {
        if (!fs.existsSync(targetPath)) {
          targetPath = undefined;
        }
      } catch {
        targetPath = undefined;
      }
    }

    if (platform === 'darwin') {
      if (!targetPath && normalizedName) {
        targetPath = findMacAppBundlePath(normalizedName);
      }

      if (!targetPath || !targetPath.toLowerCase().endsWith('.app')) {
        setMemoryCache(cacheKey, null);
        return undefined;
      }

      const dataUrl = await extractMacAppIconDataUrl(targetPath);
      setMemoryCache(cacheKey, dataUrl ?? null);
      return dataUrl;
    }

    // win32
    if (
      !targetPath ||
      !targetPath.toLowerCase().endsWith('.exe') ||
      !options.windowsGetFileIcon
    ) {
      setMemoryCache(cacheKey, null);
      return undefined;
    }

    try {
      const dataUrl = await options.windowsGetFileIcon(targetPath);
      const valid = dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : undefined;
      setMemoryCache(cacheKey, valid ?? null);
      return valid;
    } catch {
      setMemoryCache(cacheKey, null);
      return undefined;
    }
  })().finally(() => {
    inFlightResolves.delete(cacheKey);
  });

  inFlightResolves.set(cacheKey, promise);
  return promise;
}
