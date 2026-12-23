import os from 'os';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { CpuStats, DiskVolume, MemoryStats, SystemSnapshot } from './types';
import { getPlatform } from './platform';

const execFileAsync = promisify(execFile);

interface CpuTickSnapshot {
  idle: number;
  total: number;
}

let lastCpuTicks: CpuTickSnapshot | null = null;

function readCpuTicks(): CpuTickSnapshot {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

export function getCpuStats(): CpuStats {
  const cpus = os.cpus();
  const current = readCpuTicks();
  let usagePercent = 0;

  if (lastCpuTicks) {
    const idleDelta = current.idle - lastCpuTicks.idle;
    const totalDelta = current.total - lastCpuTicks.total;
    if (totalDelta > 0) {
      usagePercent = Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100));
    }
  } else if (current.total > 0) {
    // First-sample estimate
    usagePercent = Math.max(0, Math.min(100, ((current.total - current.idle) / current.total) * 100));
  }

  lastCpuTicks = current;

  return {
    model: cpus[0]?.model?.trim() || 'Unknown CPU',
    cores: cpus.length,
    usagePercent: Number(usagePercent.toFixed(1)),
    loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
  };
}

/**
 * Parses macOS `vm_stat` output to compute realistic memory metrics
 * (Active + Wired + Compressed = App/Real Used; File Cache + Inactive + Free = Available).
 */
export function parseMacVmStat(output: string, totalMem: number): MemoryStats | null {
  const pageSizeMatch = output.match(/page size of (\d+) bytes/i);
  const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;

  const extractPages = (label: string): number => {
    const regex = new RegExp(`${label}:\\s+(\\d+)\\.`, 'i');
    const match = output.match(regex);
    return match ? Number(match[1]) : 0;
  };

  const freePages = extractPages('Pages free');
  const activePages = extractPages('Pages active');
  const inactivePages = extractPages('Pages inactive');
  const speculativePages = extractPages('Pages speculative');
  const wiredPages = extractPages('Pages wired down');
  const purgeablePages = extractPages('Pages purgeable');
  const compressedPages = extractPages('Pages occupied by compressor');
  const fileBackedPages = extractPages('File-backed pages');

  if (activePages === 0 && wiredPages === 0 && freePages === 0) {
    return null;
  }

  const wired = wiredPages * pageSize;
  const compressed = compressedPages * pageSize;
  const active = activePages * pageSize;
  const cached = (fileBackedPages + purgeablePages) * pageSize;
  const free = (freePages + speculativePages) * pageSize;

  // Activity Monitor formula: App Memory + Wired + Compressed ≈ Total - (Free + Inactive/File cache reclaimable)
  const reclaimable = (freePages + inactivePages + speculativePages + purgeablePages) * pageSize;
  const available = Math.min(totalMem, Math.max(free, reclaimable));
  const used = Math.max(0, totalMem - available);
  const usagePercent = totalMem > 0 ? Number(((used / totalMem) * 100).toFixed(1)) : 0;

  return {
    total: totalMem,
    used,
    free,
    available,
    usagePercent,
    active,
    wired,
    compressed,
    cached,
  };
}

export async function getMemoryStats(): Promise<MemoryStats> {
  const total = os.totalmem();
  const free = os.freemem();
  const platform = getPlatform();

  if (platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('vm_stat', [], { timeout: 2000 });
      const parsed = parseMacVmStat(stdout, total);
      if (parsed) return parsed;
    } catch {
      // Fallback to os.freemem
    }
  }

  const used = Math.max(0, total - free);
  return {
    total,
    used,
    free,
    available: free,
    usagePercent: total > 0 ? Number(((used / total) * 100).toFixed(1)) : 0,
  };
}

async function statFsVolume(mount: string, label: string, isSystem: boolean): Promise<DiskVolume | null> {
  try {
    const stat = await fs.promises.statfs(mount);
    const total = Number(stat.bsize) * Number(stat.blocks);
    const free = Number(stat.bsize) * Number(stat.bavail);
    if (!Number.isFinite(total) || total <= 0) return null;
    const used = Math.max(0, total - free);
    const usagePercent = Number(((used / total) * 100).toFixed(1));
    return {
      mount,
      label,
      total,
      used,
      free,
      usagePercent,
      isSystem,
    };
  } catch {
    return null;
  }
}

export async function getDiskVolumes(): Promise<DiskVolume[]> {
  const platform = getPlatform();
  const volumes: DiskVolume[] = [];

  if (platform === 'darwin') {
    const rootVol = await statFsVolume('/', 'Macintosh HD', true);
    if (rootVol) {
      // Try finding the friendly name of / from /Volumes symlink
      try {
        const entries = await fs.promises.readdir('/Volumes');
        for (const entry of entries) {
          const full = path.join('/Volumes', entry);
          const lstat = await fs.promises.lstat(full);
          if (lstat.isSymbolicLink()) {
            const target = await fs.promises.readlink(full);
            if (target === '/') {
              rootVol.label = entry;
            }
          } else if (lstat.isDirectory()) {
            const extVol = await statFsVolume(full, entry, false);
            if (extVol && extVol.total > 100 * 1024 * 1024) {
              volumes.push(extVol);
            }
          }
        }
      } catch {
        // Ignore if /Volumes cannot be listed
      }
      volumes.unshift(rootVol);
    }
    return volumes;
  }

  if (platform === 'win32') {
    const systemDrive = (process.env.SystemDrive || 'C:').toUpperCase();
    // Probe drive letters A: - Z: cleanly via statfs (no PowerShell spawn latency!)
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const checks = await Promise.all(
      letters.map(async (letter) => {
        const mount = `${letter}:\\`;
        const isSys = `${letter}:` === systemDrive;
        return statFsVolume(mount, isSys ? `本地磁盘 (${letter}:)` : `磁盘 (${letter}:)`, isSys);
      })
    );
    for (const vol of checks) {
      if (vol) volumes.push(vol);
    }
    return volumes;
  }

  const rootVol = await statFsVolume('/', 'Root (/)', true);
  if (rootVol) volumes.push(rootVol);
  return volumes;
}

export async function getSystemSnapshot(): Promise<SystemSnapshot> {
  const [memory, disks] = await Promise.all([getMemoryStats(), getDiskVolumes()]);
  const cpu = getCpuStats();

  return {
    platform: getPlatform(),
    hostname: os.hostname(),
    osRelease: os.release(),
    arch: os.arch(),
    uptimeSeconds: os.uptime(),
    cpu,
    memory,
    disks,
    timestamp: Date.now(),
  };
}
