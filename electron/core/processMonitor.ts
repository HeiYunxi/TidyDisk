import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  AppProcessGroup,
  ProcessInfo,
  ProcessSnapshot,
  TerminateProcessResult,
} from './types';
import { getPlatform } from './platform';

const execFileAsync = promisify(execFile);

const PROTECTED_PROCESS_NAMES = new Set([
  // macOS / POSIX critical system daemons
  'kernel_task',
  'launchd',
  'windowserver',
  'loginwindow',
  'systemuiserver',
  'finder',
  'dock',
  'coreaudiod',
  'mds',
  'mds_stores',
  'notifyd',
  'syslogd',
  'usereventagent',
  'distnoted',
  'cfprefsd',
  'trustd',
  'securityd',
  // Windows critical processes
  'system',
  'idle',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'svchost',
  'winlogon',
  'dwm',
  'explorer',
  'fontdrvhost',
  'memory compression',
  // Self
  'tidydisk',
]);

export function isProtectedProcess(pid: number, name: string, appName?: string): boolean {
  if (!Number.isFinite(pid) || pid <= 1) return true;
  if (pid === process.pid || pid === process.ppid) return true;
  const n = name.trim().toLowerCase().replace(/\.exe$/, '');
  const a = (appName || '').trim().toLowerCase().replace(/\.exe$/, '');
  return PROTECTED_PROCESS_NAMES.has(n) || PROTECTED_PROCESS_NAMES.has(a);
}

/**
 * Extracts the native application bundle / executable path for icon resolution.
 * - macOS: outermost `.app` bundle path (e.g. `/Applications/Google Chrome.app`)
 * - Windows: absolute `.exe` path (e.g. `C:\Program Files\...\Code.exe`)
 */
export function extractAppBundlePath(
  command: string,
  platform: NodeJS.Platform = process.platform
): string | undefined {
  const trimmed = (command || '').trim();
  if (!trimmed) return undefined;

  if (platform === 'win32') {
    if (/^[a-zA-Z]:\\.*\.exe$/i.test(trimmed) || /^\\\\[^\\]+\\.*\.exe$/i.test(trimmed)) {
      return trimmed;
    }
    return undefined;
  }

  // macOS (and POSIX): non-greedy match picks the outermost `.app` bundle,
  // e.g. `/Applications/Google Chrome.app/Contents/.../Google Chrome Helper.app/...`
  // -> `/Applications/Google Chrome.app`
  const macAppMatch = trimmed.match(/^(.+?\.app)(?:\/|$)/i);
  if (macAppMatch && macAppMatch[1] && macAppMatch[1].startsWith('/')) {
    return macAppMatch[1];
  }

  return undefined;
}

/**
 * Extracts a friendly application name from a macOS/POSIX command path.
 * E.g. `/Applications/Google Chrome.app/Contents/.../Google Chrome Helper` -> `Google Chrome`
 */
export function extractFriendlyAppName(command: string): { name: string; appName: string } {
  const trimmed = command.trim();
  // Match outermost .app bundle on macOS
  const appMatch = trimmed.match(/\/([^/]+)\.app(\/|$)/);
  const baseName = path.basename(trimmed) || trimmed;

  if (appMatch && appMatch[1]) {
    return {
      name: baseName,
      appName: appMatch[1],
    };
  }

  // Clean common helper suffixes on Linux/macOS CLI binaries
  const cleanApp = baseName
    .replace(/\s+Helper(\s+\([^)]+\))?$/i, '')
    .trim();

  return {
    name: baseName,
    appName: cleanApp || baseName,
  };
}

/**
 * Parses `ps -axo pid=,ppid=,pcpu=,rss=,comm=` output (macOS & Linux).
 */
export function parsePsOutput(output: string): ProcessInfo[] {
  const processes: ProcessInfo[] = [];
  const lines = output.split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Columns: PID PPID %CPU RSS(KB) COMMAND(may contain spaces)
    const match = line.match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/);
    if (!match) continue;

    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const cpuPercent = Number(match[3]) || 0;
    const rssKb = Number(match[4]) || 0;
    const command = match[5].trim();
    const { name, appName } = extractFriendlyAppName(command);
    const appPath = extractAppBundlePath(command, 'darwin');

    processes.push({
      pid,
      ppid,
      name,
      appName,
      cpuPercent: Number(cpuPercent.toFixed(1)),
      memoryBytes: rssKb * 1024,
      command,
      appPath,
      protected: isProtectedProcess(pid, name, appName),
    });
  }

  return processes;
}

export interface WindowsRawProcessRow {
  Id?: number;
  ProcessName?: string;
  CPU?: number | null;
  WorkingSet64?: number;
  Path?: string | null;
}

export interface WindowsCpuDeltaResult {
  cpuPercentByPid: Map<number, number>;
  nextCpuMap: Map<number, number>;
}

let lastWindowsCpuMap = new Map<number, number>();
let lastWindowsSampleAt = 0;

/**
 * Computes per-process CPU% deltas from cumulative Windows PowerShell `Get-Process` CPU seconds.
 */
export function computeWindowsCpuDeltas(
  rows: Array<Pick<WindowsRawProcessRow, 'Id' | 'CPU'>>,
  prevMap: Map<number, number>,
  elapsedSec: number,
  cores: number
): WindowsCpuDeltaResult {
  const cpuPercentByPid = new Map<number, number>();
  const nextCpuMap = new Map<number, number>();
  const denominator = elapsedSec > 0 && cores > 0 ? elapsedSec * cores : 0;

  for (const row of rows) {
    const pid = Number(row.Id);
    if (!Number.isFinite(pid) || pid <= 0) continue;

    const currCpu = row.CPU;
    if (typeof currCpu !== 'number' || !Number.isFinite(currCpu) || currCpu < 0) {
      cpuPercentByPid.set(pid, 0);
      continue;
    }

    nextCpuMap.set(pid, currCpu);

    const prevCpu = prevMap.get(pid);
    if (denominator > 0 && prevCpu !== undefined && Number.isFinite(prevCpu)) {
      const delta = currCpu - prevCpu;
      if (delta > 0) {
        const pct = Math.max(0, Math.min(100, (delta / denominator) * 100));
        cpuPercentByPid.set(pid, Number(pct.toFixed(1)));
      } else {
        cpuPercentByPid.set(pid, 0);
      }
    } else {
      cpuPercentByPid.set(pid, 0);
    }
  }

  return { cpuPercentByPid, nextCpuMap };
}

function parseWindowsRawRows(jsonText: string): WindowsRawProcessRow[] {
  const trimmed = jsonText.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as WindowsRawProcessRow | WindowsRawProcessRow[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

function rowsToProcessInfos(
  rows: WindowsRawProcessRow[],
  cpuPercentByPid?: Map<number, number>
): ProcessInfo[] {
  const processes: ProcessInfo[] = [];

  for (const row of rows) {
    const pid = Number(row.Id);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const rawName = (row.ProcessName || 'Unknown').trim();
    const memoryBytes = Math.max(0, Number(row.WorkingSet64) || 0);
    const command = row.Path || rawName;
    const cpuPercent = cpuPercentByPid?.get(pid) ?? 0;
    const appPath = extractAppBundlePath(command, 'win32');

    processes.push({
      pid,
      name: rawName,
      appName: rawName,
      cpuPercent,
      memoryBytes,
      command,
      appPath,
      protected: isProtectedProcess(pid, rawName, rawName),
    });
  }

  return processes;
}

/**
 * Parses PowerShell `Get-Process | ConvertTo-Json -Compress` output on Windows.
 */
export function parseWindowsProcessJson(
  jsonText: string,
  cpuPercentByPid?: Map<number, number>
): ProcessInfo[] {
  const rows = parseWindowsRawRows(jsonText);
  return rowsToProcessInfos(rows, cpuPercentByPid);
}

export function buildProcessSnapshot(
  processes: ProcessInfo[],
  totalMemBytes: number = os.totalmem()
): ProcessSnapshot {
  const groupMap = new Map<string, AppProcessGroup>();

  for (const proc of processes) {
    const key = proc.appName.toLowerCase();
    let group = groupMap.get(key);
    if (!group) {
      group = {
        appName: proc.appName,
        processCount: 0,
        totalCpuPercent: 0,
        totalMemoryBytes: 0,
        memoryPercentOfTotal: 0,
        protected: false,
        pids: [],
        processes: [],
      };
      groupMap.set(key, group);
    }
    group.processCount += 1;
    group.totalCpuPercent += proc.cpuPercent;
    group.totalMemoryBytes += proc.memoryBytes;
    if (proc.protected) group.protected = true;
    if (!group.appPath && proc.appPath) {
      group.appPath = proc.appPath;
    }
    group.pids.push(proc.pid);
    group.processes.push(proc);
  }

  const apps = Array.from(groupMap.values()).map((g) => {
    g.totalCpuPercent = Number(g.totalCpuPercent.toFixed(1));
    g.memoryPercentOfTotal =
      totalMemBytes > 0
        ? Number(((g.totalMemoryBytes / totalMemBytes) * 100).toFixed(1))
        : 0;
    g.processes.sort((a, b) => b.memoryBytes - a.memoryBytes);
    return g;
  });

  apps.sort((a, b) => b.totalMemoryBytes - a.totalMemoryBytes);
  const sortedProcs = [...processes].sort((a, b) => b.memoryBytes - a.memoryBytes);

  return {
    totalProcesses: sortedProcs.length,
    totalApps: apps.length,
    apps,
    processes: sortedProcs,
    timestamp: Date.now(),
  };
}

export async function getRunningProcesses(): Promise<ProcessSnapshot> {
  const platform = getPlatform();

  if (platform === 'win32') {
    try {
      const psScript =
        'Get-Process | Select-Object Id,ProcessName,CPU,WorkingSet64,Path | ConvertTo-Json -Compress';
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 12000, maxBuffer: 8 * 1024 * 1024 }
      );
      const now = Date.now();
      const rows = parseWindowsRawRows(stdout);
      const elapsedSec = lastWindowsSampleAt > 0 ? (now - lastWindowsSampleAt) / 1000 : 0;
      const cores = Math.max(1, os.cpus().length);
      const { cpuPercentByPid, nextCpuMap } = computeWindowsCpuDeltas(
        rows,
        lastWindowsCpuMap,
        elapsedSec,
        cores
      );
      lastWindowsCpuMap = nextCpuMap;
      lastWindowsSampleAt = now;
      const list = rowsToProcessInfos(rows, cpuPercentByPid);
      return buildProcessSnapshot(list);
    } catch {
      return buildProcessSnapshot([]);
    }
  }

  try {
    const { stdout } = await execFileAsync(
      'ps',
      ['-axo', 'pid=,ppid=,pcpu=,rss=,comm='],
      { timeout: 4000, maxBuffer: 8 * 1024 * 1024 }
    );
    const list = parsePsOutput(stdout);
    return buildProcessSnapshot(list);
  } catch {
    return buildProcessSnapshot([]);
  }
}

export async function terminateProcesses(
  pids: number[],
  force = false
): Promise<TerminateProcessResult> {
  const snapshot = await getRunningProcesses();
  const procByPid = new Map(snapshot.processes.map((p) => [p.pid, p]));

  let terminatedCount = 0;
  const failed: Array<{ pid: number; error: string }> = [];

  for (const pid of Array.from(new Set(pids))) {
    const info = procByPid.get(pid);
    if (isProtectedProcess(pid, info?.name || '', info?.appName || '')) {
      failed.push({ pid, error: '系统关键进程或自身进程受安全保护，禁止结束' });
      continue;
    }

    try {
      if (getPlatform() === 'win32') {
        const args = ['/PID', String(pid)];
        if (force) args.unshift('/F');
        await execFileAsync('taskkill', args, { timeout: 4000 });
      } else {
        process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
      }
      terminatedCount += 1;
    } catch (err) {
      failed.push({
        pid,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    success: terminatedCount > 0 && failed.length === 0,
    terminatedCount,
    failed,
  };
}
