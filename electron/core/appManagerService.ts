import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  AppLeftoverCategory,
  AppLeftoverItem,
  AppLeftoverScanResult,
  InstalledAppInfo,
  StartupItem,
  StartupItemScope,
  StartupToggleResult,
} from './types';
import { resolveAppIconDataUrl } from './appIconService';
import { expandPath, getPlatform, isProtectedPath } from './platform';

const execFileAsync = promisify(execFile);

const APP_SCAN_CONCURRENCY = 8;
const PLUTIL_TIMEOUT_MS = 3000;
const DU_TIMEOUT_MS = 4000;
const POWERSHELL_TIMEOUT_MS = 12000;
const LAUNCHCTL_TIMEOUT_MS = 3000;
const WALK_MAX_DEPTH = 8;
const WALK_MAX_ENTRIES = 5000;

const GENERIC_APP_TOKENS = new Set([
  'app',
  'apps',
  'application',
  'applications',
  'pro',
  'plus',
  'lite',
  'free',
  'mac',
  'macos',
  'win',
  'windows',
  'home',
  'data',
  'user',
  'users',
  'test',
  'demo',
  'tool',
  'tools',
  'helper',
  'agent',
  'client',
  'server',
  'desktop',
  'studio',
  'cloud',
  'drive',
  'sync',
  'mail',
  'chat',
  'note',
  'notes',
  'code',
  'edit',
  'editor',
  'player',
  'viewer',
  'reader',
  'browser',
  'manager',
  'cleaner',
  'system',
  'config',
  'cache',
  'caches',
  'logs',
  'temp',
  'tmp',
  'default',
  'common',
  'shared',
  'local',
  'global',
  'update',
  'updater',
  'setup',
  'install',
  'installer',
  'microsoft',
  'google',
  'adobe',
  'apple',
  'mozilla',
  'jetbrains',
  'electron',
  'chromium',
]);

const LEFTOVER_EXTENSION_PATTERNS = [
  /\.lssharedfilelist\.plist$/i,
  /\.plist\.lockfile$/i,
  /\.plist$/i,
  /\.savedstate$/i,
  /\.binarycookies$/i,
  /\.log$/i,
  /\.cache$/i,
];

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  async function run(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => run()));
  return results;
}

function stripLeftoverSuffix(name: string): string {
  let result = name.trim();
  for (const pattern of LEFTOVER_EXTENSION_PATTERNS) {
    if (pattern.test(result)) {
      result = result.replace(pattern, '');
      break;
    }
  }
  return result.trim();
}

function isAppleSystemIdentifier(lowerName: string): boolean {
  return (
    lowerName.startsWith('com.apple.') ||
    lowerName.startsWith('group.com.apple.') ||
    lowerName.startsWith('apple.')
  );
}

function hasBoundaryAfterPrefix(str: string, prefix: string): boolean {
  if (!str.startsWith(prefix)) return false;
  if (str.length === prefix.length) return true;
  const next = str[prefix.length];
  return next === '.' || next === '-' || next === '_' || next === ' ';
}

/**
 * Pure matching helper to determine whether a library/AppData entry belongs to an application.
 * Designed to avoid false positives on short/generic names and Apple system identifiers.
 */
export function matchAppLeftoverName(
  entryName: string,
  appName: string,
  bundleId?: string
): boolean {
  const rawEntry = (entryName || '').trim();
  if (!rawEntry || rawEntry.startsWith('.')) return false;

  const entryLower = rawEntry.toLowerCase();
  const entryBaseLower = stripLeftoverSuffix(rawEntry).toLowerCase();
  if (!entryBaseLower) return false;

  const normalizedBundleId = (bundleId || '').trim().toLowerCase();

  // Never match com.apple.* entries unless the app itself owns that exact Apple bundleId
  if (isAppleSystemIdentifier(entryLower) || isAppleSystemIdentifier(entryBaseLower)) {
    if (!normalizedBundleId || !isAppleSystemIdentifier(normalizedBundleId)) {
      return false;
    }
    return (
      entryBaseLower === normalizedBundleId ||
      entryLower === normalizedBundleId ||
      hasBoundaryAfterPrefix(entryBaseLower, normalizedBundleId) ||
      hasBoundaryAfterPrefix(entryLower, normalizedBundleId) ||
      entryBaseLower.endsWith(`.${normalizedBundleId}`)
    );
  }

  // 1) Highest confidence: bundleId match (exact, boundary prefix, or team/group container suffix)
  if (normalizedBundleId.length >= 4 && !GENERIC_APP_TOKENS.has(normalizedBundleId)) {
    if (
      entryBaseLower === normalizedBundleId ||
      entryLower === normalizedBundleId ||
      hasBoundaryAfterPrefix(entryBaseLower, normalizedBundleId) ||
      hasBoundaryAfterPrefix(entryLower, normalizedBundleId) ||
      entryBaseLower.endsWith(`.${normalizedBundleId}`) ||
      entryLower.includes(`.${normalizedBundleId}.`)
    ) {
      return true;
    }
  }

  // 2) Application name matching (strict length >= 4, generic blocklist, boundary-aware)
  const cleanAppName = (appName || '')
    .trim()
    .replace(/\.(app|exe)$/i, '')
    .trim();
  const nameLower = cleanAppName.toLowerCase();
  if (nameLower.length < 4 || GENERIC_APP_TOKENS.has(nameLower)) {
    return false;
  }

  const candidates = new Set<string>([nameLower]);
  const dashed = nameLower.replace(/\s+/g, '-');
  const underscored = nameLower.replace(/\s+/g, '_');
  const compact = nameLower.replace(/[\s_-]+/g, '');

  if (dashed.length >= 4 && !GENERIC_APP_TOKENS.has(dashed)) candidates.add(dashed);
  if (underscored.length >= 4 && !GENERIC_APP_TOKENS.has(underscored)) candidates.add(underscored);

  for (const candidate of candidates) {
    if (entryBaseLower === candidate) return true;
    if (hasBoundaryAfterPrefix(entryBaseLower, candidate)) return true;
    // Match reverse-DNS suffix like `org.mozilla.firefox` when candidate is sufficiently specific
    if (candidate.length >= 5 && entryBaseLower.endsWith(`.${candidate}`)) {
      return true;
    }
  }

  // Exact match on compact form (e.g. "Google Chrome" <-> "GoogleChrome") without substring drift
  if (compact.length >= 4 && !GENERIC_APP_TOKENS.has(compact)) {
    const compactEntry = entryBaseLower.replace(/[\s_-]+/g, '');
    if (compactEntry === compact) {
      return true;
    }
  }

  return false;
}

/**
 * Derives a concise, human-readable display name for a startup agent/item.
 */
export function deriveStartupDisplayName(label: string, programPath?: string): string {
  const cleanProgram = (programPath || '').trim();
  if (cleanProgram) {
    const appMatch = cleanProgram.match(/([^/\\]+)\.app(?:\/|$)/i);
    if (appMatch && appMatch[1]) {
      return appMatch[1];
    }
  }

  const cleanLabel = (label || '').trim();
  if (!cleanLabel) {
    return cleanProgram ? path.basename(cleanProgram) : 'Unknown';
  }

  // Convert reverse-DNS label like `com.docker.helper` -> `docker.helper` or `Raycast`
  const parts = cleanLabel.split('.').filter(Boolean);
  if (parts.length >= 3 && /^(com|org|net|io|app|me|co|dev|cn|jp|de|uk)$/i.test(parts[0])) {
    const tail = parts.slice(1).join(' ');
    return tail.length <= 42 ? tail : parts[parts.length - 1];
  }
  return cleanLabel;
}

/**
 * Pure parser for macOS LaunchAgent plist JSON output (`plutil -convert json -o -`).
 */
export function parseLaunchAgentPlistJson(
  plistData: unknown,
  filePath: string,
  scope: StartupItemScope
): StartupItem | null {
  const normalizedPath = (filePath || '').trim();
  if (!normalizedPath) return null;

  const baseName = path.basename(normalizedPath);
  const disabledBySuffix = baseName.toLowerCase().endsWith('.plist.disabled');
  const fallbackLabel = baseName
    .replace(/\.plist\.disabled$/i, '')
    .replace(/\.plist$/i, '');

  const obj =
    plistData && typeof plistData === 'object' && !Array.isArray(plistData)
      ? (plistData as Record<string, unknown>)
      : {};

  const rawLabel = typeof obj.Label === 'string' && obj.Label.trim() ? obj.Label.trim() : fallbackLabel;
  if (!rawLabel) return null;

  let programPath: string | undefined;
  if (typeof obj.Program === 'string' && obj.Program.trim()) {
    programPath = obj.Program.trim();
  } else if (
    Array.isArray(obj.ProgramArguments) &&
    typeof obj.ProgramArguments[0] === 'string' &&
    obj.ProgramArguments[0].trim()
  ) {
    programPath = obj.ProgramArguments[0].trim();
  }

  const disabledByFlag = obj.Disabled === true;
  const enabled = !disabledBySuffix && !disabledByFlag;

  return {
    id: `${scope}:${normalizedPath}`,
    name: deriveStartupDisplayName(rawLabel, programPath),
    label: rawLabel,
    scope,
    sourcePath: normalizedPath,
    programPath,
    enabled,
    canToggle: scope === 'user',
    canDelete: scope === 'user',
  };
}

function cleanWindowsPathString(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  let cleaned = raw.trim();
  if (!cleaned) return undefined;

  // Strip surrounding quotes and trailing icon index like ",0" or ",-101"
  if (cleaned.startsWith('"')) {
    const endQuote = cleaned.indexOf('"', 1);
    if (endQuote > 1) {
      cleaned = cleaned.slice(1, endQuote);
    } else {
      cleaned = cleaned.replace(/^"+|"+$/g, '');
    }
  } else {
    cleaned = cleaned.replace(/,-?\d+$/, '').trim();
  }

  cleaned = cleaned.replace(/,-?\d+$/, '').trim();
  return cleaned || undefined;
}

function parseWindowsInstallDate(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (/^\d{8}$/.test(trimmed)) {
    const year = Number(trimmed.slice(0, 4));
    const month = Number(trimmed.slice(4, 6)) - 1;
    const day = Number(trimmed.slice(6, 8));
    const ts = new Date(year, month, day).getTime();
    return Number.isFinite(ts) ? ts : 0;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Pure parser for PowerShell `ConvertTo-Json` output of Windows Uninstall registry entries.
 */
export function parseWindowsRegistryUninstallJson(rawJson: string): InstalledAppInfo[] {
  const trimmed = (rawJson || '').trim();
  if (!trimmed) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set<string>();
  const apps: InstalledAppInfo[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    if (item.SystemComponent === 1 || item.SystemComponent === '1') continue;

    const name = typeof item.DisplayName === 'string' ? item.DisplayName.trim() : '';
    if (!name) continue;

    const version =
      typeof item.DisplayVersion === 'string' && item.DisplayVersion.trim()
        ? item.DisplayVersion.trim()
        : undefined;
    const installLoc = cleanWindowsPathString(
      typeof item.InstallLocation === 'string' ? item.InstallLocation : undefined
    );
    const displayIconPath = cleanWindowsPathString(
      typeof item.DisplayIcon === 'string' ? item.DisplayIcon : undefined
    );
    const uninstallCommand =
      typeof item.UninstallString === 'string' && item.UninstallString.trim()
        ? item.UninstallString.trim()
        : undefined;
    const keyName = typeof item.PSChildName === 'string' ? item.PSChildName.trim() : '';

    const appPath = installLoc || (displayIconPath ? path.win32.dirname(displayIconPath) : '');
    const dedupeKey = `${name.toLowerCase()}::${(version || '').toLowerCase()}::${appPath.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const estimatedKb =
      typeof item.EstimatedSize === 'number'
        ? item.EstimatedSize
        : typeof item.EstimatedSize === 'string'
        ? Number(item.EstimatedSize)
        : 0;
    const sizeBytes = Number.isFinite(estimatedKb) && estimatedKb > 0 ? Math.round(estimatedKb * 1024) : 0;
    const modifiedAt = parseWindowsInstallDate(
      typeof item.InstallDate === 'string' ? item.InstallDate : undefined
    );

    const isSelf = name.toLowerCase().includes('tidydisk');
    const isSystemProtected = isSelf || !appPath || isProtectedPath(appPath, 'win32');

    apps.push({
      id: `registry:${keyName || dedupeKey}`,
      name,
      bundleId: keyName || undefined,
      version,
      appPath: appPath || displayIconPath || '',
      sizeBytes,
      modifiedAt,
      source: 'registry',
      isSystemProtected,
      uninstallCommand,
    });
  }

  return apps;
}

/**
 * Pure parser for PowerShell `ConvertTo-Json` output of Windows Run registry entries.
 */
export function parseWindowsStartupJson(
  rawJson: string,
  scope: StartupItemScope = 'user',
  registryPath = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
): StartupItem[] {
  const trimmed = (rawJson || '').trim();
  if (!trimmed) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const items: StartupItem[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const name = typeof entry.Name === 'string' ? entry.Name.trim() : '';
    const command = typeof entry.Value === 'string' ? entry.Value.trim() : '';
    const enabled = entry.Enabled === undefined ? true : Boolean(entry.Enabled);
    if (!name) continue;

    items.push({
      id: `${scope}:reg:${name}`,
      name,
      label: name,
      scope,
      sourcePath: `${registryPath}\\${name}`,
      programPath: cleanWindowsPathString(command) || command || undefined,
      enabled,
      canToggle: scope === 'user',
      canDelete: false,
    });
  }

  return items;
}

async function computeBoundedDirSize(targetPath: string): Promise<number> {
  let visited = 0;

  async function walk(current: string, depth: number): Promise<number> {
    if (depth > WALK_MAX_DEPTH || visited >= WALK_MAX_ENTRIES) return 0;
    visited += 1;
    try {
      const st = await fs.promises.lstat(current);
      if (st.isSymbolicLink()) return 0;
      if (!st.isDirectory()) return st.size;

      const entries = await fs.promises.readdir(current, { withFileTypes: true });
      let total = 0;
      for (const entry of entries) {
        if (visited >= WALK_MAX_ENTRIES) break;
        if (entry.isSymbolicLink()) continue;
        const child = path.join(current, entry.name);
        if (entry.isDirectory()) {
          total += await walk(child, depth + 1);
        } else {
          visited += 1;
          try {
            const childStat = await fs.promises.lstat(child);
            if (!childStat.isSymbolicLink()) {
              total += childStat.size;
            }
          } catch {
            // Skip unreadable file
          }
        }
      }
      return total;
    } catch {
      return 0;
    }
  }

  return walk(targetPath, 0);
}

async function getFastEntrySize(targetPath: string, isDirectory: boolean): Promise<number> {
  if (!isDirectory) {
    try {
      const st = await fs.promises.lstat(targetPath);
      return st.isSymbolicLink() ? 0 : st.size;
    } catch {
      return 0;
    }
  }

  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('/usr/bin/du', ['-sk', targetPath], {
        timeout: DU_TIMEOUT_MS,
        maxBuffer: 256 * 1024,
      });
      const match = stdout.trim().match(/^(\d+)/);
      if (match) {
        return Number(match[1]) * 1024;
      }
    } catch (err) {
      const partialStdout = (err as { stdout?: string } | null)?.stdout;
      if (typeof partialStdout === 'string') {
        const match = partialStdout.trim().match(/^(\d+)/);
        if (match) {
          return Number(match[1]) * 1024;
        }
      }
    }
  }

  return computeBoundedDirSize(targetPath);
}

async function readPlistAsJson(plistPath: string): Promise<Record<string, unknown> | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', plistPath],
      { timeout: PLUTIL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function collectMacAppBundles(): Promise<
  Array<{ appPath: string; source: 'applications' | 'user-applications' }>
> {
  const roots: Array<{ dir: string; source: 'applications' | 'user-applications' }> = [
    { dir: '/Applications', source: 'applications' },
    { dir: path.join(os.homedir(), 'Applications'), source: 'user-applications' },
  ];

  const collected: Array<{ appPath: string; source: 'applications' | 'user-applications' }> = [];
  const seen = new Set<string>();

  async function isSymlinkToSystem(targetPath: string): Promise<boolean> {
    try {
      const lst = await fs.promises.lstat(targetPath);
      if (!lst.isSymbolicLink()) return false;
      const real = await fs.promises.realpath(targetPath);
      const lower = real.toLowerCase();
      return lower.startsWith('/system/') || lower.startsWith('/usr/');
    } catch {
      return true;
    }
  }

  for (const root of roots) {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(root.dir, entry.name);

      if (entry.name.toLowerCase().endsWith('.app')) {
        if (await isSymlinkToSystem(fullPath)) continue;
        const key = fullPath.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          collected.push({ appPath: fullPath, source: root.source });
        }
        continue;
      }

      // Scan one level inside non-.app subfolders (e.g. /Applications/Utilities or vendor folders)
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        try {
          const subEntries = await fs.promises.readdir(fullPath, { withFileTypes: true });
          for (const sub of subEntries) {
            if (sub.name.startsWith('.') || !sub.name.toLowerCase().endsWith('.app')) continue;
            const subPath = path.join(fullPath, sub.name);
            if (await isSymlinkToSystem(subPath)) continue;
            const key = subPath.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              collected.push({ appPath: subPath, source: root.source });
            }
          }
        } catch {
          // Skip unreadable subdirectories
        }
      }
    }
  }

  return collected;
}

async function scanMacInstalledApps(): Promise<InstalledAppInfo[]> {
  const bundles = await collectMacAppBundles();

  const items = await mapWithConcurrency(
    bundles,
    APP_SCAN_CONCURRENCY,
    async ({ appPath, source }): Promise<InstalledAppInfo | null> => {
      try {
        const stat = await fs.promises.stat(appPath);
        if (!stat.isDirectory()) return null;

        const plistPath = path.join(appPath, 'Contents', 'Info.plist');
        const [plist, sizeBytes] = await Promise.all([
          readPlistAsJson(plistPath),
          getFastEntrySize(appPath, true),
        ]);

        const fallbackName = path.basename(appPath).replace(/\.app$/i, '');
        const displayName =
          (typeof plist?.CFBundleDisplayName === 'string' && plist.CFBundleDisplayName.trim()) ||
          (typeof plist?.CFBundleName === 'string' && plist.CFBundleName.trim()) ||
          fallbackName;
        const bundleId =
          typeof plist?.CFBundleIdentifier === 'string' && plist.CFBundleIdentifier.trim()
            ? plist.CFBundleIdentifier.trim()
            : undefined;
        const version =
          (typeof plist?.CFBundleShortVersionString === 'string' &&
            plist.CFBundleShortVersionString.trim()) ||
          (typeof plist?.CFBundleVersion === 'string' && plist.CFBundleVersion.trim()) ||
          undefined;

        const iconDataUrl = await resolveAppIconDataUrl({
          appPath,
          appName: displayName,
          platform: 'darwin',
        });

        const lowerName = displayName.toLowerCase();
        const lowerBase = fallbackName.toLowerCase();
        const lowerBid = (bundleId || '').toLowerCase();
        const isSelf =
          lowerName === 'tidydisk' ||
          lowerBase === 'tidydisk' ||
          lowerBid.includes('tidydisk');
        const isSystemProtected = isSelf || isProtectedPath(appPath, 'darwin');

        return {
          id: appPath,
          name: displayName,
          bundleId,
          version,
          appPath,
          sizeBytes,
          modifiedAt: stat.mtimeMs || 0,
          iconDataUrl,
          source,
          isSystemProtected,
        };
      } catch {
        return null;
      }
    }
  );

  return items
    .filter((x): x is InstalledAppInfo => x !== null)
    .sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
}

async function scanWindowsInstalledApps(
  windowsGetFileIcon?: (exePath: string) => Promise<string | undefined>
): Promise<InstalledAppInfo[]> {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$paths = @(',
    '  "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '  "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
    '  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*"',
    ')',
    '$items = foreach ($p in $paths) {',
    '  Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 } | Select-Object DisplayName, DisplayVersion, InstallLocation, DisplayIcon, EstimatedSize, UninstallString, InstallDate, PSChildName',
    '}',
    '$items | ConvertTo-Json -Compress -Depth 2',
  ].join('; ');

  let stdout = '';
  try {
    const res = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: POWERSHELL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }
    );
    stdout = res.stdout;
  } catch {
    return [];
  }

  const apps = parseWindowsRegistryUninstallJson(stdout);

  if (windowsGetFileIcon && apps.length > 0) {
    // Also extract icons from DisplayIcon exe paths when available
    let rawIconMap = new Map<string, string>();
    try {
      const parsed = JSON.parse(stdout.trim());
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>;
        const name = typeof r.DisplayName === 'string' ? r.DisplayName.trim() : '';
        const iconPath = cleanWindowsPathString(
          typeof r.DisplayIcon === 'string' ? r.DisplayIcon : undefined
        );
        if (name && iconPath && iconPath.toLowerCase().endsWith('.exe')) {
          rawIconMap.set(name.toLowerCase(), iconPath);
        }
      }
    } catch {
      rawIconMap = new Map();
    }

    await mapWithConcurrency(apps, APP_SCAN_CONCURRENCY, async (app) => {
      const exePath = rawIconMap.get(app.name.toLowerCase());
      if (!exePath) return;
      try {
        const iconDataUrl = await resolveAppIconDataUrl({
          appPath: exePath,
          appName: app.name,
          platform: 'win32',
          windowsGetFileIcon,
        });
        if (iconDataUrl) {
          app.iconDataUrl = iconDataUrl;
        }
      } catch {
        // Ignore individual icon extraction failures
      }
    });
  }

  return apps.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
}

/**
 * Scans installed applications across macOS (`/Applications`, `~/Applications`)
 * and Windows (HKLM / WOW6432Node / HKCU Uninstall registry keys).
 */
export async function scanInstalledApps(options?: {
  windowsGetFileIcon?: (exePath: string) => Promise<string | undefined>;
}): Promise<InstalledAppInfo[]> {
  const platform = getPlatform();
  if (platform === 'darwin') {
    return scanMacInstalledApps();
  }
  if (platform === 'win32') {
    return scanWindowsInstalledApps(options?.windowsGetFileIcon);
  }
  return [];
}

function getDefaultLeftoverRoots(): Array<{ dir: string; category: AppLeftoverCategory }> {
  const platform = getPlatform();
  const home = os.homedir();

  if (platform === 'darwin') {
    const lib = path.join(home, 'Library');
    return [
      { dir: path.join(lib, 'Application Support'), category: 'support' },
      { dir: path.join(lib, 'Caches'), category: 'cache' },
      { dir: path.join(lib, 'Preferences'), category: 'preferences' },
      { dir: path.join(lib, 'Containers'), category: 'container' },
      { dir: path.join(lib, 'Group Containers'), category: 'container' },
      { dir: path.join(lib, 'Logs'), category: 'logs' },
      { dir: path.join(lib, 'Saved Application State'), category: 'state' },
      { dir: path.join(lib, 'HTTPStorages'), category: 'cache' },
      { dir: path.join(lib, 'WebKit'), category: 'cache' },
    ];
  }

  if (platform === 'win32') {
    const appData = expandPath('%APPDATA%');
    const localAppData = expandPath('%LOCALAPPDATA%');
    return [
      { dir: appData, category: 'support' },
      { dir: localAppData, category: 'support' },
      { dir: path.join(localAppData, 'Temp'), category: 'cache' },
    ];
  }

  return [
    { dir: path.join(home, '.config'), category: 'preferences' },
    { dir: path.join(home, '.cache'), category: 'cache' },
    { dir: path.join(home, '.local', 'share'), category: 'support' },
  ];
}

/**
 * Scans associated leftover directories & files for a specific application.
 */
export async function scanAppLeftovers(
  app: Pick<InstalledAppInfo, 'id' | 'name' | 'bundleId' | 'appPath'>,
  options?: { baseDirs?: Array<{ dir: string; category: AppLeftoverCategory }> }
): Promise<AppLeftoverScanResult> {
  const startedAt = Date.now();
  const roots = options?.baseDirs ?? getDefaultLeftoverRoots();
  const resolvedAppPath = app.appPath ? path.resolve(app.appPath).toLowerCase() : '';

  const candidates: Array<{
    fullPath: string;
    name: string;
    category: AppLeftoverCategory;
    isDirectory: boolean;
  }> = [];
  const seenPaths = new Set<string>();

  for (const root of roots) {
    if (!root.dir) continue;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!matchAppLeftoverName(entry.name, app.name, app.bundleId)) continue;

      const fullPath = path.resolve(path.join(root.dir, entry.name));
      const key = fullPath.toLowerCase();
      if (seenPaths.has(key) || (resolvedAppPath && key === resolvedAppPath)) continue;
      seenPaths.add(key);

      candidates.push({
        fullPath,
        name: entry.name,
        category: root.category,
        isDirectory: entry.isDirectory(),
      });
    }
  }

  const leftovers = await mapWithConcurrency(
    candidates,
    APP_SCAN_CONCURRENCY,
    async (c): Promise<AppLeftoverItem> => {
      const sizeBytes = await getFastEntrySize(c.fullPath, c.isDirectory);
      return {
        path: c.fullPath,
        name: c.name,
        category: c.category,
        sizeBytes,
        isDirectory: c.isDirectory,
      };
    }
  );

  leftovers.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
  const totalLeftoverBytes = leftovers.reduce((acc, item) => acc + item.sizeBytes, 0);

  return {
    appId: app.id,
    appPath: app.appPath,
    leftovers,
    totalLeftoverBytes,
    durationMs: Date.now() - startedAt,
  };
}

async function scanMacStartupItems(
  customDirs?: Array<{ dir: string; scope: StartupItemScope }>
): Promise<StartupItem[]> {
  const dirs = customDirs ?? [
    { dir: path.join(os.homedir(), 'Library', 'LaunchAgents'), scope: 'user' as StartupItemScope },
    { dir: '/Library/LaunchAgents', scope: 'system' as StartupItemScope },
  ];

  const targets: Array<{ filePath: string; scope: StartupItemScope }> = [];

  for (const { dir, scope } of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (!lower.endsWith('.plist') && !lower.endsWith('.plist.disabled')) continue;
      targets.push({ filePath: path.join(dir, entry.name), scope });
    }
  }

  const items = await mapWithConcurrency(
    targets,
    APP_SCAN_CONCURRENCY,
    async ({ filePath, scope }): Promise<StartupItem | null> => {
      const plistJson = await readPlistAsJson(filePath);
      return parseLaunchAgentPlistJson(plistJson, filePath, scope);
    }
  );

  return items
    .filter((x): x is StartupItem => x !== null)
    .sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === 'user' ? -1 : 1;
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

function getWindowsStartupFolder(): string {
  return path.join(
    expandPath('%APPDATA%'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup'
  );
}

async function scanWindowsStartupItems(): Promise<StartupItem[]> {
  const results: StartupItem[] = [];

  // 1) Registry HKCU Run & RunDisabled
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$out = @()',
    '$runPath = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"',
    '$disabledPath = "HKCU:\\Software\\TidyDisk\\StartupDisabled"',
    'if (Test-Path $runPath) {',
    '  $props = (Get-ItemProperty -Path $runPath -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { $_.Name -notlike "PS*" }',
    '  foreach ($p in $props) { $out += [PSCustomObject]@{ Name = $p.Name; Value = [string]$p.Value; Enabled = $true } }',
    '}',
    'if (Test-Path $disabledPath) {',
    '  $props = (Get-ItemProperty -Path $disabledPath -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { $_.Name -notlike "PS*" }',
    '  foreach ($p in $props) { $out += [PSCustomObject]@{ Name = $p.Name; Value = [string]$p.Value; Enabled = $false } }',
    '}',
    '$out | ConvertTo-Json -Compress -Depth 2',
  ].join('; ');

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: POWERSHELL_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 }
    );
    results.push(...parseWindowsStartupJson(stdout, 'user'));
  } catch {
    // Continue to startup folder
  }

  // 2) Registry HKLM Run (read-only system scope)
  const hklmScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$runPath = "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"',
    '$out = @()',
    'if (Test-Path $runPath) {',
    '  $props = (Get-ItemProperty -Path $runPath -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { $_.Name -notlike "PS*" }',
    '  foreach ($p in $props) { $out += [PSCustomObject]@{ Name = $p.Name; Value = [string]$p.Value; Enabled = $true } }',
    '}',
    '$out | ConvertTo-Json -Compress -Depth 2',
  ].join('; ');

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', hklmScript],
      { timeout: POWERSHELL_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 }
    );
    results.push(
      ...parseWindowsStartupJson(
        stdout,
        'system',
        'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
      )
    );
  } catch {
    // Ignore HKLM read failures
  }

  // 3) Startup folder
  const startupDir = getWindowsStartupFolder();
  try {
    const entries = await fs.promises.readdir(startupDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      if (entry.name.toLowerCase() === 'desktop.ini') continue;
      const fullPath = path.join(startupDir, entry.name);
      const isDisabled = entry.name.toLowerCase().endsWith('.disabled');
      const displayName = entry.name
        .replace(/\.disabled$/i, '')
        .replace(/\.(lnk|exe|bat|cmd|vbs)$/i, '');

      results.push({
        id: `user:folder:${fullPath}`,
        name: displayName || entry.name,
        label: entry.name,
        scope: 'user',
        sourcePath: fullPath,
        programPath: fullPath,
        enabled: !isDisabled,
        canToggle: true,
        canDelete: true,
      });
    }
  } catch {
    // Startup folder may not exist
  }

  return results.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === 'user' ? -1 : 1;
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Scans login/startup items across macOS LaunchAgents and Windows Run/Startup.
 */
export async function scanStartupItems(options?: {
  darwinDirs?: Array<{ dir: string; scope: StartupItemScope }>;
}): Promise<StartupItem[]> {
  if (options?.darwinDirs) {
    return scanMacStartupItems(options.darwinDirs);
  }

  const platform = getPlatform();
  if (platform === 'darwin') {
    return scanMacStartupItems();
  }
  if (platform === 'win32') {
    return scanWindowsStartupItems();
  }
  return [];
}

/**
 * Safely enables or disables a user-level startup item.
 */
export async function toggleStartupItem(
  item: StartupItem,
  enable: boolean
): Promise<StartupToggleResult> {
  if (!item || item.scope !== 'user' || !item.canToggle) {
    return {
      ok: false,
      enabled: item?.enabled ?? false,
      message: '系统级启动项受保护，仅支持只读查看',
    };
  }

  const platform = getPlatform();

  if (platform === 'darwin') {
    const userAgentsDir = path.resolve(path.join(os.homedir(), 'Library', 'LaunchAgents'));
    const resolved = path.resolve(item.sourcePath);

    // Strictly validate target is a direct child inside ~/Library/LaunchAgents
    if (path.dirname(resolved) !== userAgentsDir) {
      return {
        ok: false,
        enabled: item.enabled,
        message: '路径不在用户 LaunchAgents 目录内，已拒绝修改',
      };
    }

    const baseName = path.basename(resolved);
    const lowerBase = baseName.toLowerCase();
    if (!lowerBase.endsWith('.plist') && !lowerBase.endsWith('.plist.disabled')) {
      return {
        ok: false,
        enabled: item.enabled,
        message: '仅支持切换 .plist 启动项文件',
      };
    }

    try {
      await fs.promises.access(resolved, fs.constants.F_OK);
    } catch {
      return {
        ok: false,
        enabled: item.enabled,
        message: '启动项文件不存在或已被移动',
      };
    }

    const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;

    if (!enable) {
      // Best-effort unload/bootout so it stops immediately
      if (uid !== undefined && lowerBase.endsWith('.plist')) {
        await execFileAsync('/bin/launchctl', ['bootout', `gui/${uid}`, resolved], {
          timeout: LAUNCHCTL_TIMEOUT_MS,
        }).catch(() =>
          execFileAsync('/bin/launchctl', ['unload', '-w', resolved], {
            timeout: LAUNCHCTL_TIMEOUT_MS,
          }).catch(() => undefined)
        );
      }

      const targetPath = lowerBase.endsWith('.plist.disabled')
        ? resolved
        : `${resolved}.disabled`;

      try {
        if (targetPath !== resolved) {
          await fs.promises.rename(resolved, targetPath);
        }
        return { ok: true, enabled: false };
      } catch (err) {
        return {
          ok: false,
          enabled: item.enabled,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    } else {
      const targetPath = lowerBase.endsWith('.plist.disabled')
        ? resolved.slice(0, -'.disabled'.length)
        : resolved;

      try {
        if (targetPath !== resolved) {
          await fs.promises.rename(resolved, targetPath);
        }
        // Clear Disabled flag inside plist if present
        await execFileAsync(
          '/usr/bin/plutil',
          ['-replace', 'Disabled', '-bool', 'false', targetPath],
          { timeout: PLUTIL_TIMEOUT_MS }
        ).catch(() => undefined);

        if (uid !== undefined) {
          await execFileAsync('/bin/launchctl', ['bootstrap', `gui/${uid}`, targetPath], {
            timeout: LAUNCHCTL_TIMEOUT_MS,
          }).catch(() => undefined);
        }

        return { ok: true, enabled: true };
      } catch (err) {
        return {
          ok: false,
          enabled: item.enabled,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  if (platform === 'win32') {
    // 1) Startup folder file toggle
    const startupDir = path.resolve(getWindowsStartupFolder());
    if (!item.sourcePath.toUpperCase().startsWith('HKCU\\')) {
      const resolved = path.resolve(item.sourcePath);
      if (path.dirname(resolved).toLowerCase() !== startupDir.toLowerCase()) {
        return {
          ok: false,
          enabled: item.enabled,
          message: '路径不在用户 Startup 目录内，已拒绝修改',
        };
      }
      const isDisabled = resolved.toLowerCase().endsWith('.disabled');
      const targetPath = enable
        ? isDisabled
          ? resolved.slice(0, -'.disabled'.length)
          : resolved
        : isDisabled
        ? resolved
        : `${resolved}.disabled`;
      try {
        if (targetPath !== resolved) {
          await fs.promises.rename(resolved, targetPath);
        }
        return { ok: true, enabled: enable };
      } catch (err) {
        return {
          ok: false,
          enabled: item.enabled,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // 2) Registry HKCU Run <-> HKCU\Software\TidyDisk\StartupDisabled
    const escapedName = item.label.replace(/'/g, "''");
    const fromKey = enable
      ? 'HKCU:\\Software\\TidyDisk\\StartupDisabled'
      : 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    const toKey = enable
      ? 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
      : 'HKCU:\\Software\\TidyDisk\\StartupDisabled';

    const script = [
      `$name = '${escapedName}'`,
      `$from = '${fromKey}'`,
      `$to = '${toKey}'`,
      'if (-not (Test-Path $to)) { New-Item -Path $to -Force | Out-Null }',
      '$val = (Get-ItemProperty -Path $from -Name $name -ErrorAction Stop).$name',
      'Set-ItemProperty -Path $to -Name $name -Value $val',
      'Remove-ItemProperty -Path $from -Name $name -ErrorAction SilentlyContinue',
    ].join('; ');

    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: POWERSHELL_TIMEOUT_MS }
      );
      return { ok: true, enabled: enable };
    } catch (err) {
      return {
        ok: false,
        enabled: item.enabled,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    ok: false,
    enabled: item.enabled,
    message: '当前操作系统不支持切换启动项',
  };
}
