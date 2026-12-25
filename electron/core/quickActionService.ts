import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { QuickActionKind, QuickActionResult, ScreenshotMode } from './types';

const execFileAsync = promisify(execFile);

export interface WorkAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PinnedWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
}

export function getDefaultScreenshotDir(): string {
  return path.join(os.homedir(), 'Pictures', 'TidyDisk Screenshots');
}

export function resolveScreenshotDir(customDir?: string): string {
  const trimmed = (customDir || '').trim();
  if (!trimmed) return getDefaultScreenshotDir();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function buildScreenshotFileName(mode: ScreenshotMode, date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') +
    '_' +
    [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('-');
  const suffix = Math.random().toString(36).slice(2, 6);
  return `TidyDisk_${stamp}_${mode}_${suffix}.png`;
}

/**
 * Computes initial logical window bounds for a floating pinned screenshot.
 * Accounts for HiDPI Retina scaleFactor so a 2x screenshot opens at 1:1 visual size,
 * clamped neatly into the display workArea with slight stagger for multiple pins.
 */
export function computePinnedWindowBounds(
  naturalWidth: number,
  naturalHeight: number,
  workArea: WorkAreaRect,
  scaleFactor = 1,
  staggerIndex = 0
): PinnedWindowBounds {
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const safeNatW = Math.max(1, Math.round(naturalWidth || 320));
  const safeNatH = Math.max(1, Math.round(naturalHeight || 200));

  let logicalW = Math.round(safeNatW / safeScale);
  let logicalH = Math.round(safeNatH / safeScale);

  const maxW = Math.max(240, Math.round(workArea.width * 0.82));
  const maxH = Math.max(180, Math.round(workArea.height * 0.82));
  const minW = 140;
  const minH = 90;

  if (logicalW > maxW || logicalH > maxH) {
    const ratio = Math.min(maxW / logicalW, maxH / logicalH);
    logicalW = Math.max(minW, Math.round(logicalW * ratio));
    logicalH = Math.max(minH, Math.round(logicalH * ratio));
  }

  const width = Math.max(minW, logicalW);
  const height = Math.max(minH, logicalH);

  const offset = (Math.max(0, staggerIndex) % 6) * 26;
  const rawX = workArea.x + Math.round((workArea.width - width) / 2) + offset;
  const rawY = workArea.y + Math.round((workArea.height - height) / 2) + offset;

  const maxX = workArea.x + Math.max(0, workArea.width - width);
  const maxY = workArea.y + Math.max(0, workArea.height - height);

  return {
    x: Math.min(maxX, Math.max(workArea.x, rawX)),
    y: Math.min(maxY, Math.max(workArea.y, rawY)),
    width,
    height,
    logicalWidth: width,
    logicalHeight: height,
  };
}

export function computeScaledPinSize(
  baseWidth: number,
  baseHeight: number,
  zoom: number,
  workArea: WorkAreaRect
): { width: number; height: number; zoom: number } {
  const clampedZoom = Math.min(3, Math.max(0.25, Math.round(zoom * 100) / 100));
  const maxW = Math.max(240, Math.round(workArea.width * 0.94));
  const maxH = Math.max(180, Math.round(workArea.height * 0.94));

  let width = Math.max(110, Math.round(baseWidth * clampedZoom));
  let height = Math.max(72, Math.round(baseHeight * clampedZoom));

  if (width > maxW || height > maxH) {
    const ratio = Math.min(maxW / width, maxH / height);
    width = Math.max(110, Math.round(width * ratio));
    height = Math.max(72, Math.round(height * ratio));
  }

  return { width, height, zoom: clampedZoom };
}

export async function captureMacScreenshot(
  mode: ScreenshotMode,
  outputPath: string
): Promise<{ ok: boolean; canceled?: boolean; message?: string }> {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const args: string[] = ['-x'];
  if (mode === 'area') {
    args.push('-i');
  } else if (mode === 'window') {
    args.push('-i', '-W');
  }
  args.push(outputPath);

  try {
    await execFileAsync('/usr/sbin/screencapture', args, { timeout: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!fs.existsSync(outputPath)) {
      return { ok: false, canceled: true, message: msg };
    }
  }

  if (!fs.existsSync(outputPath)) {
    return { ok: false, canceled: true, message: '已取消截图' };
  }

  const stat = await fs.promises.stat(outputPath).catch(() => null);
  if (!stat || stat.size < 64) {
    await fs.promises.unlink(outputPath).catch(() => undefined);
    return { ok: false, canceled: true, message: '已取消截图' };
  }

  return { ok: true };
}

export async function captureWindowsFullScreenshot(
  outputPath: string
): Promise<{ ok: boolean; message?: string }> {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const escapedPath = outputPath.replace(/'/g, "''");
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
    '$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)',
    `$bmp.Save('${escapedPath}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    '$g.Dispose()',
    '$bmp.Dispose()',
  ].join('; ');

  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 15_000, windowsHide: true }
    );
    if (fs.existsSync(outputPath)) {
      return { ok: true };
    }
    return { ok: false, message: '未生成截图文件' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export function getPrimaryLocalIpv4Addresses(): Array<{ iface: string; address: string }> {
  const nets = os.networkInterfaces();
  const list: Array<{ iface: string; address: string; priority: number }> = [];

  for (const [iface, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.address) continue;
      let priority = 50;
      const lower = iface.toLowerCase();
      if (lower === 'en0' || lower.includes('wi-fi') || lower.includes('wlan')) priority = 10;
      else if (lower.startsWith('en') || lower.includes('ethernet') || lower.startsWith('eth')) priority = 20;
      else if (lower.startsWith('utun') || lower.startsWith('tun') || lower.includes('vpn')) priority = 80;
      list.push({ iface, address: entry.address, priority });
    }
  }

  list.sort((a, b) => a.priority - b.priority || a.iface.localeCompare(b.iface));
  return list.map(({ iface, address }) => ({ iface, address }));
}

export async function runSystemQuickAction(
  kind: QuickActionKind,
  deps: {
    screenshotDir?: string;
    copyText?: (text: string) => void;
    openPath?: (targetPath: string) => Promise<string>;
  } = {}
): Promise<QuickActionResult> {
  if (kind === 'copy-ip') {
    const ips = getPrimaryLocalIpv4Addresses();
    if (ips.length === 0) {
      return { ok: false, message: '未检测到可用局域网 IPv4 地址' };
    }
    const primary = ips[0];
    deps.copyText?.(primary.address);
    const detail = ips.map((x) => `${x.iface}: ${x.address}`).join(' · ');
    return {
      ok: true,
      message: `已复制本机 IP：${primary.address}`,
      detail,
    };
  }

  if (kind === 'open-screenshots-dir') {
    const dir = resolveScreenshotDir(deps.screenshotDir);
    await fs.promises.mkdir(dir, { recursive: true });
    if (deps.openPath) {
      await deps.openPath(dir);
    }
    return { ok: true, message: '已打开截图目录', detail: dir };
  }

  if (kind === 'flush-dns') {
    try {
      if (process.platform === 'darwin') {
        await execFileAsync('/usr/bin/dscacheutil', ['-flushcache'], { timeout: 8000 });
        return { ok: true, message: '已刷新 macOS DNS 缓存' };
      }
      if (process.platform === 'win32') {
        await execFileAsync('ipconfig', ['/flushdns'], { timeout: 8000, windowsHide: true });
        return { ok: true, message: '已刷新 Windows DNS 缓存' };
      }
      return { ok: false, message: '当前系统不支持一键刷新 DNS' };
    } catch (err) {
      return { ok: false, message: `刷新 DNS 失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  if (kind === 'toggle-hidden-files') {
    try {
      if (process.platform === 'darwin') {
        let currentlyShown = false;
        try {
          const { stdout } = await execFileAsync(
            '/usr/bin/defaults',
            ['read', 'com.apple.finder', 'AppleShowAllFiles'],
            { timeout: 5000 }
          );
          const norm = stdout.trim().toLowerCase();
          currentlyShown = norm === 'true' || norm === '1' || norm === 'yes';
        } catch {
          currentlyShown = false;
        }
        const nextShow = !currentlyShown;
        await execFileAsync(
          '/usr/bin/defaults',
          ['write', 'com.apple.finder', 'AppleShowAllFiles', '-bool', nextShow ? 'true' : 'false'],
          { timeout: 5000 }
        );
        await execFileAsync('/usr/bin/killall', ['Finder'], { timeout: 5000 }).catch(() => undefined);
        return {
          ok: true,
          message: nextShow ? '已开启显示隐藏文件（Finder 已重启）' : '已隐藏系统隐藏文件（Finder 已重启）',
        };
      }
      if (process.platform === 'win32') {
        const script = [
          "$p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'",
          '$cur = (Get-ItemProperty -Path $p -Name Hidden -ErrorAction SilentlyContinue).Hidden',
          '$next = if ($cur -eq 1) { 2 } else { 1 }',
          'Set-ItemProperty -Path $p -Name Hidden -Value $next',
          'Write-Output $next',
        ].join('; ');
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { timeout: 8000, windowsHide: true }
        );
        const shown = stdout.trim() === '1';
        return {
          ok: true,
          message: shown ? '已开启显示隐藏文件' : '已隐藏系统隐藏文件',
        };
      }
      return { ok: false, message: '当前系统不支持切换隐藏文件' };
    } catch (err) {
      return { ok: false, message: `切换隐藏文件失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  if (kind === 'lock-screen') {
    try {
      if (process.platform === 'darwin') {
        await execFileAsync('/usr/bin/pmset', ['displaysleepnow'], { timeout: 5000 });
        return { ok: true, message: '已触发息屏锁屏' };
      }
      if (process.platform === 'win32') {
        await execFileAsync('rundll32.exe', ['user32.dll,LockWorkStation'], {
          timeout: 5000,
          windowsHide: true,
        });
        return { ok: true, message: '已锁定屏幕' };
      }
      return { ok: false, message: '当前系统不支持一键锁屏' };
    } catch (err) {
      return { ok: false, message: `锁屏失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  return { ok: false, message: '未知快捷操作' };
}
