import type { CleanerCategory, FileCategory, RiskLevel } from '../types/electron';

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const dm = Math.max(0, decimals);
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(i === 0 ? 0 : dm)} ${sizes[i]}`;
}

export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分钟`;
  return `${mins} 分钟`;
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export const RISK_META: Record<
  RiskLevel,
  { label: string; badgeClass: string; tip: string }
> = {
  safe: {
    label: '安全可清',
    badgeClass: 'badge-safe',
    tip: '系统或软件会自动重建，清理无副作用',
  },
  moderate: {
    label: '建议核对',
    badgeClass: 'badge-moderate',
    tip: '清理后可能需要重新下载依赖或安装包',
  },
  caution: {
    label: '谨慎清理',
    badgeClass: 'badge-caution',
    tip: '体积较大（如离线 AI 模型），请确认不再需要后手动勾选',
  },
};

export const CLEANER_CATEGORY_LABELS: Record<CleanerCategory, string> = {
  system: '系统缓存',
  browser: '浏览器缓存',
  developer: '开发与构建',
  logs: '日志与崩溃报告',
  downloads: '旧安装包',
};

export const FILE_CATEGORY_COLORS: Record<FileCategory, string> = {
  videos: '#0284c7',
  images: '#ec4899',
  installers: '#f59e0b',
  archives: '#0891b2',
  documents: '#2563eb',
  code: '#10b981',
  design: '#f43f5e',
  audio: '#14b8a6',
  other: '#94a3b8',
};
