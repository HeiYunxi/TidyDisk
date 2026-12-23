import os from 'os';
import path from 'path';
import fs from 'fs';
import { PlatformType, QuickDirectory } from './types';

export function getPlatform(): PlatformType {
  if (process.platform === 'darwin') return 'darwin';
  if (process.platform === 'win32') return 'win32';
  return 'linux';
}

/**
 * Expands `~` and Windows-style `%ENV_VAR%` or POSIX `$HOME` tokens safely.
 */
export function expandPath(inputPath: string): string {
  const home = os.homedir();
  let expanded = inputPath;

  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(home, expanded.slice(1));
  }

  // Expand Windows %VAR% tokens
  expanded = expanded.replace(/%([^%]+)%/g, (_, key: string) => {
    const val = process.env[key];
    if (val) return val;
    if (key.toUpperCase() === 'USERPROFILE') return home;
    if (key.toUpperCase() === 'LOCALAPPDATA') return path.join(home, 'AppData', 'Local');
    if (key.toUpperCase() === 'APPDATA') return path.join(home, 'AppData', 'Roaming');
    if (key.toUpperCase() === 'TEMP' || key.toUpperCase() === 'TMP') return os.tmpdir();
    return '';
  });

  return path.normalize(expanded);
}

/**
 * Strict protected-path guard for macOS, Windows, and Linux.
 * Prevents accidental deletion of OS roots, home root, system directories, etc.
 */
export function isProtectedPath(targetPath: string, platform: PlatformType = getPlatform()): boolean {
  if (!targetPath || !targetPath.trim()) return true;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const resolved = pathMod.resolve(targetPath);
  const home = pathMod.resolve(os.homedir());

  // Never allow deleting filesystem roots or user home root itself
  const parsed = pathMod.parse(resolved);
  if (resolved === parsed.root) return true;
  if (normalizeForCompare(resolved, platform) === normalizeForCompare(home, platform)) {
    return true;
  }

  // Never allow deleting key top-level user directories themselves (children are fine)
  const criticalUserRoots = [
    pathMod.join(home, 'Desktop'),
    pathMod.join(home, 'Documents'),
    pathMod.join(home, 'Downloads'),
    pathMod.join(home, 'Pictures'),
    pathMod.join(home, 'Movies'),
    pathMod.join(home, 'Music'),
    pathMod.join(home, 'Library'),
    pathMod.join(home, 'AppData'),
    pathMod.join(home, 'AppData', 'Local'),
    pathMod.join(home, 'AppData', 'Roaming'),
  ];
  for (const dir of criticalUserRoots) {
    if (normalizeForCompare(resolved, platform) === normalizeForCompare(dir, platform)) {
      return true;
    }
  }

  const normalized = normalizeForCompare(resolved, platform);

  if (platform === 'darwin') {
    const macProtectedPrefixes = [
      '/system',
      '/usr',
      '/bin',
      '/sbin',
      '/etc',
      '/dev',
      '/cores',
      '/library/apple',
      '/private/etc',
      '/private/var/vm',
      '/private/var/db',
      '/applications/utilities',
    ];
    return macProtectedPrefixes.some(
      (prefix) => normalized === prefix || normalized.startsWith(prefix + '/')
    );
  }

  if (platform === 'win32') {
    const winDir = normalizeForCompare(process.env.WINDIR || 'C:\\Windows', 'win32');
    const progFiles = normalizeForCompare(process.env.ProgramFiles || 'C:\\Program Files', 'win32');
    const progFilesX86 = normalizeForCompare(
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      'win32'
    );
    const systemRoot = normalizeForCompare(process.env.SystemDrive ? `${process.env.SystemDrive}\\` : 'C:\\', 'win32');
    const winProtectedPrefixes = [
      winDir,
      progFiles,
      progFilesX86,
      normalizeForCompare(pathMod.join(systemRoot, 'ProgramData', 'Microsoft'), 'win32'),
      normalizeForCompare(pathMod.join(systemRoot, 'System Volume Information'), 'win32'),
      normalizeForCompare(pathMod.join(systemRoot, '$Recycle.Bin'), 'win32'),
    ];
    return winProtectedPrefixes.some(
      (prefix) => normalized === prefix || normalized.startsWith(prefix + '\\')
    );
  }

  const linuxProtected = ['/bin', '/boot', '/dev', '/etc', '/lib', '/proc', '/root', '/sbin', '/sys', '/usr'];
  return linuxProtected.some(
    (prefix) => normalized === prefix || normalized.startsWith(prefix + '/')
  );
}

function normalizeForCompare(p: string, platform: PlatformType): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  return platform === 'win32' || platform === 'darwin' ? cleaned.toLowerCase() : cleaned;
}

export function getQuickDirectories(): QuickDirectory[] {
  const home = os.homedir();
  const platform = getPlatform();
  const candidates: Array<{ id: string; label: string; path: string }> = [
    { id: 'downloads', label: '下载 (Downloads)', path: path.join(home, 'Downloads') },
    { id: 'desktop', label: '桌面 (Desktop)', path: path.join(home, 'Desktop') },
    { id: 'documents', label: '文稿 (Documents)', path: path.join(home, 'Documents') },
    { id: 'home', label: '用户主目录', path: home },
  ];

  if (platform === 'darwin') {
    candidates.push({ id: 'pictures', label: '图片 (Pictures)', path: path.join(home, 'Pictures') });
    candidates.push({ id: 'apps', label: '应用程序', path: '/Applications' });
  } else if (platform === 'win32') {
    candidates.push({ id: 'pictures', label: '图片 (Pictures)', path: path.join(home, 'Pictures') });
    candidates.push({ id: 'videos', label: '视频 (Videos)', path: path.join(home, 'Videos') });
  }

  return candidates.map((c) => ({
    ...c,
    exists: fs.existsSync(c.path),
  }));
}

export function getPlatformDisplayName(platform: PlatformType = getPlatform()): string {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'win32') return 'Windows';
  return 'Linux';
}
