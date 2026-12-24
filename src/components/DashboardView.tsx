import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Copy,
  Cpu,
  FolderKanban,
  HardDrive,
  Images,
  MemoryStick,
  Monitor,
  Network,
  RefreshCw,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import type { CleanupHistorySummary, SystemSnapshot } from '../types/electron';
import type { NavTab } from './Sidebar';
import { formatBytes, formatDateTime, formatUptime } from '../utils/format';
import { ProcessMonitorCard } from './ProcessMonitorCard';

interface DashboardViewProps {
  snapshot: SystemSnapshot | null;
  cpuHistory: number[];
  ramHistory: number[];
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onAnalyzePath: (mount: string) => void;
}

const RingGauge: React.FC<{
  percent: number;
  gradFrom: string;
  gradTo: string;
  glowColor: string;
  label: string;
  sub: string;
}> = ({ percent, gradFrom, gradTo, glowColor, label, sub }) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `ring-grad-${uid}`;
  const glowId = `ring-glow-${uid}`;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div style={{ position: 'relative', width: 116, height: 116, flexShrink: 0 }}>
      <svg width="116" height="116" viewBox="0 0 116 116" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={gradFrom} />
            <stop offset="100%" stopColor={gradTo} />
          </linearGradient>
          <filter id={glowId} x="-25%" y="-25%" width="150%" height="150%">
            <feDropShadow dx="0" dy="2" stdDeviation="3.5" floodColor={glowColor} />
          </filter>
        </defs>
        <circle
          cx="58"
          cy="58"
          r={radius}
          fill="none"
          stroke="var(--bg-subtle)"
          strokeWidth="10"
        />
        <circle
          cx="58"
          cy="58"
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 58 58)"
          filter={`url(#${glowId})`}
          style={{ transition: 'stroke-dashoffset 0.45s cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span className="bento-metric" style={{ fontSize: 21 }}>
          {label}
        </span>
        <span className="muted" style={{ fontSize: 11, marginTop: 1 }}>
          {sub}
        </span>
      </div>
    </div>
  );
};

const StreamingSparkline: React.FC<{
  values: number[];
  stroke: string;
  fillFrom: string;
  label: string;
}> = ({ values, stroke, fillFrom, label }) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `spark-grad-${uid}`;
  const width = 320;
  const height = 68;
  const padTop = 8;
  const padBottom = 6;
  const padRight = 8;
  const plotW = width - padRight;
  const plotH = height - padTop - padBottom;

  const safeValues = values.length > 1 ? values : [0, values[0] ?? 0];
  const step = plotW / Math.max(1, safeValues.length - 1);

  const coords = safeValues.map((v, i) => {
    const clamped = Math.max(0, Math.min(100, v));
    const x = i * step;
    const y = padTop + plotH - (clamped / 100) * plotH;
    return { x, y };
  });

  const linePoints = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = coords[coords.length - 1];
  const areaPoints = `0,${height - padBottom} ${linePoints} ${last.x.toFixed(1)},${height - padBottom}`;
  const midY = padTop + plotH * 0.5;

  return (
    <div className="bento-spark-wrap">
      <div className="row-between" style={{ marginBottom: 6 }}>
        <span className="bento-sub">{label}</span>
        <span className="mono muted" style={{ fontSize: 10.5 }}>
          0% – 100%
        </span>
      </div>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        style={{ display: 'block', overflow: 'visible' }}
        aria-label={label}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fillFrom} stopOpacity="0.28" />
            <stop offset="100%" stopColor={fillFrom} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Reference dashed gridlines at 100% and 50% */}
        <line
          x1="0"
          y1={padTop}
          x2={plotW}
          y2={padTop}
          stroke="var(--border-strong)"
          strokeOpacity="0.45"
          strokeDasharray="3 4"
          strokeWidth="1"
        />
        <line
          x1="0"
          y1={midY}
          x2={plotW}
          y2={midY}
          stroke="var(--border-strong)"
          strokeOpacity="0.55"
          strokeDasharray="3 4"
          strokeWidth="1"
        />

        {/* Gradient area & crisp polyline */}
        <polygon points={areaPoints} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={linePoints}
        />

        {/* Glowing current-value end dot */}
        <circle cx={last.x} cy={last.y} r="5.5" fill={stroke} opacity="0.22" />
        <circle cx={last.x} cy={last.y} r="3" fill={stroke} stroke="var(--bg-card)" strokeWidth="1.5" />
      </svg>
    </div>
  );
};

interface QuickActionItem {
  tab: NavTab;
  title: string;
  desc: string;
  wellClass: string;
  icon: React.ReactNode;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    tab: 'cleaner',
    title: '智能清理',
    desc: '系统缓存、浏览器残留、npm/pip/Xcode 与旧安装包',
    wellClass: 'icon-well-accent',
    icon: <Trash2 size={17} />,
  },
  {
    tab: 'analyzer',
    title: '空间分析',
    desc: '交互式 Treemap 树状图钻取大目录与超大文件排行',
    wellClass: 'icon-well-success',
    icon: <HardDrive size={17} />,
  },
  {
    tab: 'duplicates',
    title: '重复与空目录',
    desc: '三级哈希精准去重，智能保留副本并清理空目录',
    wellClass: 'icon-well-warning',
    icon: <Copy size={17} />,
  },
  {
    tab: 'organizer',
    title: '文件智能整理',
    desc: '本地规则 + AI 语义分类，强制预览且支持一键撤销',
    wellClass: 'icon-well-violet',
    icon: <FolderKanban size={17} />,
  },
  {
    tab: 'media',
    title: '画廊',
    desc: '跨目录平铺浏览图片与视频，按月筛选并批量清理',
    wellClass: 'icon-well-danger',
    icon: <Images size={17} />,
  },
  {
    tab: 'network',
    title: '网络诊断',
    desc: '网卡代理检测、活跃连接抓取与 DNS / TCP / Ping',
    wellClass: 'icon-well-cyan',
    icon: <Network size={17} />,
  },
];

function getCpuStatus(percent: number): { label: string; badgeClass: string } {
  if (percent >= 80) return { label: '高负载', badgeClass: 'badge-caution' };
  if (percent >= 50) return { label: '繁忙', badgeClass: 'badge-moderate' };
  if (percent >= 20) return { label: '正常', badgeClass: 'badge-info' };
  return { label: '空闲', badgeClass: 'badge-safe' };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  snapshot,
  cpuHistory,
  ramHistory,
  onRefresh,
  onNavigate,
  onAnalyzePath,
}) => {
  const [cleanupHistory, setCleanupHistory] = useState<CleanupHistorySummary | null>(null);

  const fetchCleanupHistory = useCallback(async () => {
    try {
      const summary = await window.tidyApi.getCleanupHistory();
      setCleanupHistory(summary);
    } catch {
      // Ignore transient IPC errors
    }
  }, []);

  useEffect(() => {
    void fetchCleanupHistory();
  }, [fetchCleanupHistory]);

  const handleRefreshAll = () => {
    onRefresh();
    void fetchCleanupHistory();
  };

  if (!snapshot) {
    return (
      <div className="empty-state">
        <RefreshCw size={24} className="spin" />
        <div>正在读取系统内存、CPU 与磁盘信息...</div>
      </div>
    );
  }

  const { memory, cpu, disks } = snapshot;
  const recentCleanups = (cleanupHistory?.recent || []).slice(0, 5);
  const maxRecentFreed = Math.max(1, ...recentCleanups.map((item) => item.freedBytes));

  const ramPalette =
    memory.usagePercent > 85
      ? { from: '#f43f5e', to: '#e11d48', glow: 'rgba(225, 29, 72, 0.35)' }
      : memory.usagePercent > 65
      ? { from: '#f59e0b', to: '#d97706', glow: 'rgba(217, 119, 6, 0.32)' }
      : { from: '#4f46e5', to: '#7c3aed', glow: 'rgba(79, 70, 229, 0.32)' };

  const cpuStatus = getCpuStatus(cpu.usagePercent);
  const osLabel =
    snapshot.platform === 'darwin'
      ? 'macOS'
      : snapshot.platform === 'win32'
      ? 'Windows'
      : 'Linux';

  const hasMacVmBreakdown = memory.active !== undefined;
  const activeWiredBytes = (memory.active || 0) + (memory.wired || 0);
  const compressedCachedBytes = (memory.compressed || 0) + (memory.cached || 0);

  return (
    <div className="stack-md">
      {/* Compact Hero Header Strip */}
      <div className="hero-strip row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="row" style={{ gap: 13, minWidth: 0 }}>
          <div className="icon-well icon-well-accent">
            <Monitor size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="row-wrap" style={{ gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.015em' }}>
                {snapshot.hostname}
              </span>
              <span className="badge badge-info">
                {osLabel} · {snapshot.arch}
              </span>
              <span className="badge badge-safe">
                <span className="status-dot status-dot-live" style={{ width: 6, height: 6 }} />
                实时遥测
              </span>
            </div>
            <div className="muted truncate" style={{ fontSize: 12, marginTop: 2 }}>
              {cpu.model} · {cpu.cores} 核心 · 已持续运行 {formatUptime(snapshot.uptimeSeconds)}
            </div>
          </div>
        </div>

        <button type="button" className="btn btn-sm" onClick={handleRefreshAll}>
          <RefreshCw size={13} />
          <span>立即刷新</span>
        </button>
      </div>

      {/* Primary Telemetry Row (2-col Bento) */}
      <div className="grid-2">
        {/* RAM Bento Card */}
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <span className="icon-well icon-well-sm icon-well-accent">
                <MemoryStick size={15} />
              </span>
              <span>内存实时监控 (RAM)</span>
            </div>
            <span className="badge badge-neutral tabular-nums">
              总计 {formatBytes(memory.total, 1)}
            </span>
          </div>

          <div className="row" style={{ gap: 18, alignItems: 'center' }}>
            <RingGauge
              percent={memory.usagePercent}
              gradFrom={ramPalette.from}
              gradTo={ramPalette.to}
              glowColor={ramPalette.glow}
              label={`${memory.usagePercent.toFixed(0)}%`}
              sub="已占用"
            />

            <div className="grid-2" style={{ flex: 1, gap: 8 }}>
              <div className="kpi-tile">
                <span className="kpi-label">实际已用</span>
                <span className="kpi-value">{formatBytes(memory.used, 2)}</span>
              </div>
              <div className="kpi-tile">
                <span className="kpi-label">可用内存</span>
                <span className="kpi-value" style={{ color: 'var(--success)' }}>
                  {formatBytes(memory.available, 2)}
                </span>
              </div>
              {hasMacVmBreakdown ? (
                <>
                  <div className="kpi-tile">
                    <span className="kpi-label">活跃 + 联动</span>
                    <span className="kpi-value" style={{ fontSize: 14 }}>
                      {formatBytes(activeWiredBytes, 1)}
                    </span>
                  </div>
                  <div className="kpi-tile">
                    <span className="kpi-label">压缩 + 缓存</span>
                    <span className="kpi-value" style={{ fontSize: 14 }}>
                      {formatBytes(compressedCachedBytes, 1)}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="kpi-tile">
                    <span className="kpi-label">空闲内存</span>
                    <span className="kpi-value" style={{ fontSize: 14 }}>
                      {formatBytes(memory.free, 1)}
                    </span>
                  </div>
                  <div className="kpi-tile">
                    <span className="kpi-label">占用率</span>
                    <span className="kpi-value" style={{ fontSize: 14 }}>
                      {memory.usagePercent.toFixed(1)}%
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          <StreamingSparkline
            values={ramHistory}
            stroke="var(--accent)"
            fillFrom="#6366f1"
            label="近期内存占用趋势"
          />
        </section>

        {/* CPU Bento Card */}
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <span className="icon-well icon-well-sm icon-well-violet">
                <Cpu size={15} />
              </span>
              <span>处理器实时负载 (CPU)</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className={`badge ${cpuStatus.badgeClass}`}>{cpuStatus.label}</span>
              <span className="bento-metric" style={{ fontSize: 22, color: 'var(--violet)' }}>
                {cpu.usagePercent.toFixed(1)}%
              </span>
            </div>
          </div>

          <div className="stack-sm">
            <div className="progress-track" style={{ height: 10 }}>
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(100, cpu.usagePercent)}%`,
                  background: 'linear-gradient(90deg, #4f46e5 0%, #7c3aed 60%, #a78bfa 100%)',
                }}
              />
            </div>

            <div className="grid-3" style={{ gap: 8, marginTop: 6 }}>
              <div className="kpi-tile">
                <span className="kpi-label">逻辑核心</span>
                <span className="kpi-value">{cpu.cores} 核</span>
              </div>
              <div className="kpi-tile">
                <span className="kpi-label">1 分钟负载</span>
                <span className="kpi-value">{(cpu.loadAvg[0] ?? 0).toFixed(2)}</span>
              </div>
              <div className="kpi-tile">
                <span className="kpi-label">5 分钟负载</span>
                <span className="kpi-value">{(cpu.loadAvg[1] ?? 0).toFixed(2)}</span>
              </div>
            </div>
          </div>

          <StreamingSparkline
            values={cpuHistory}
            stroke="var(--violet)"
            fillFrom="#8b5cf6"
            label="实时 CPU 负载曲线"
          />
        </section>
      </div>

      {/* Storage Volumes Bento */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <span className="icon-well icon-well-sm icon-well-success">
              <HardDrive size={15} />
            </span>
            <span>磁盘与卷容量概览</span>
          </div>
          <span className="badge badge-neutral">共检测到 {disks.length} 个存储卷</span>
        </div>

        <div className="grid-2">
          {disks.map((disk) => {
            const barGradient =
              disk.usagePercent > 88
                ? 'linear-gradient(90deg, #f43f5e, #e11d48)'
                : disk.usagePercent > 72
                ? 'linear-gradient(90deg, #f59e0b, #d97706)'
                : 'linear-gradient(90deg, #10b981, #059669)';

            return (
              <div key={disk.mount} className="bento-volume-card">
                <div className="row-between" style={{ marginBottom: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <strong className="truncate" style={{ fontSize: 14 }}>
                        {disk.label}
                      </strong>
                      <span className={`badge ${disk.isSystem ? 'badge-info' : 'badge-neutral'}`}>
                        {disk.isSystem ? '系统盘' : '外置卷'}
                      </span>
                    </div>
                    <div className="mono muted truncate" style={{ fontSize: 11.5, marginTop: 2 }}>
                      {disk.mount}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onAnalyzePath(disk.isSystem ? '' : disk.mount)}
                  >
                    <span>分析空间</span>
                    <ArrowRight size={13} />
                  </button>
                </div>

                <div className="row-between" style={{ marginBottom: 6 }}>
                  <span
                    className="tabular-nums"
                    style={{ fontSize: 15, fontWeight: 700, color: 'var(--success)' }}
                  >
                    剩余 {formatBytes(disk.free, 1)}
                  </span>
                  <span className="muted tabular-nums" style={{ fontSize: 12 }}>
                    已用 {disk.usagePercent}%
                  </span>
                </div>

                <div className="progress-track" style={{ height: 8, marginBottom: 8 }}>
                  <div
                    className="progress-fill"
                    style={{ width: `${Math.min(100, disk.usagePercent)}%`, background: barGradient }}
                  />
                </div>

                <div className="row-between muted tabular-nums" style={{ fontSize: 11.5 }}>
                  <span>已用 {formatBytes(disk.used, 1)}</span>
                  <span>总容量 {formatBytes(disk.total, 1)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Actions Bento Grid (6 Shortcuts) */}
      <section className="stack-sm">
        <div className="row-between">
          <span style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text-secondary)' }}>
            快捷工作台
          </span>
          <span className="muted" style={{ fontSize: 11.5 }}>
            一键直达核心清理、分析、画廊与网络诊断工具
          </span>
        </div>

        <div className="grid-3">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.tab}
              type="button"
              className="bento-action-card"
              onClick={() => onNavigate(action.tab)}
            >
              <div className="row-between">
                <div className="row" style={{ gap: 10 }}>
                  <span className={`icon-well ${action.wellClass}`}>{action.icon}</span>
                  <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                    {action.title}
                  </strong>
                </div>
                <ChevronRight size={16} className="bento-action-chevron" />
              </div>
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                {action.desc}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Cleanup Space-Saved Scorecard */}
      <section className="card stack-sm">
        <div className="card-header" style={{ marginBottom: 4 }}>
          <div className="card-title">
            <span className="icon-well icon-well-sm icon-well-warning">
              <Trophy size={15} />
            </span>
            <span>清理释放成绩单</span>
            {cleanupHistory && cleanupHistory.totalRuns > 0 && (
              <span className="badge badge-safe">累计 {cleanupHistory.totalRuns} 次清理</span>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('cleaner')}>
            <Sparkles size={13} color="var(--accent)" />
            <span>去扫描清理</span>
            <ArrowRight size={13} />
          </button>
        </div>

        <div className="grid-4" style={{ gap: 10 }}>
          <div className="kpi-tile">
            <span className="kpi-label">累计释放空间</span>
            <span className="kpi-value" style={{ fontSize: 20, color: 'var(--success)' }}>
              {formatBytes(cleanupHistory?.lifetimeFreedBytes || 0)}
            </span>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">近 30 天释放</span>
            <span className="kpi-value" style={{ fontSize: 20, color: 'var(--accent)' }}>
              {formatBytes(cleanupHistory?.last30DaysFreedBytes || 0)}
            </span>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">清理次数</span>
            <span className="kpi-value" style={{ fontSize: 20 }}>
              {(cleanupHistory?.totalRuns || 0).toLocaleString()}
              <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginLeft: 3 }}>
                次
              </span>
            </span>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">已清理项目</span>
            <span className="kpi-value" style={{ fontSize: 20 }}>
              {(cleanupHistory?.totalDeletedItems || 0).toLocaleString()}
              <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginLeft: 3 }}>
                项
              </span>
            </span>
          </div>
        </div>

        {!cleanupHistory || cleanupHistory.totalRuns === 0 ? (
          <div
            className="row-between"
            style={{
              marginTop: 4,
              padding: '12px 14px',
              borderRadius: 11,
              background: 'var(--bg-subtle)',
              border: '1px dashed var(--border-strong)',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div className="muted" style={{ fontSize: 12.5 }}>
              还没有清理记录。立即扫描系统缓存、浏览器垃圾与开发构建产物，开启你的空间瘦身记录！
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onNavigate('cleaner')}
            >
              <Trash2 size={13} />
              <span>去扫描清理</span>
            </button>
          </div>
        ) : (
          <div className="stack-sm" style={{ gap: 6, marginTop: 4 }}>
            <div className="muted" style={{ fontSize: 11.5 }}>
              最近 {recentCleanups.length} 次清理释放趋势
            </div>
            {recentCleanups.map((entry) => {
              const barPct = Math.max(4, Math.min(100, (entry.freedBytes / maxRecentFreed) * 100));
              return (
                <div key={entry.id} className="bento-history-row">
                  <span
                    className="mono muted"
                    style={{ width: 124, flexShrink: 0, fontSize: 11.5 }}
                  >
                    {formatDateTime(entry.timestamp)}
                  </span>
                  <span
                    className={`badge ${
                      entry.mode === 'permanent' ? 'badge-caution' : 'badge-safe'
                    }`}
                    style={{ width: 64, justifyContent: 'center', flexShrink: 0 }}
                  >
                    {entry.mode === 'permanent' ? '彻底删除' : '废纸篓'}
                  </span>
                  <div className="progress-track" style={{ height: 7, flex: 1 }}>
                    <div
                      className="progress-fill"
                      style={{
                        width: `${barPct}%`,
                        background:
                          entry.mode === 'permanent'
                            ? 'linear-gradient(90deg, #f59e0b, #e11d48)'
                            : 'linear-gradient(90deg, #10b981, #4f46e5)',
                      }}
                    />
                  </div>
                  <strong
                    className="tabular-nums"
                    style={{ width: 78, textAlign: 'right', flexShrink: 0 }}
                  >
                    {formatBytes(entry.freedBytes)}
                  </strong>
                  <span
                    className="muted tabular-nums"
                    style={{ width: 58, textAlign: 'right', flexShrink: 0, fontSize: 11.5 }}
                  >
                    {entry.deletedCount} 项
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Running Programs & Processes Monitor */}
      <ProcessMonitorCard onTerminated={handleRefreshAll} />
    </div>
  );
};
