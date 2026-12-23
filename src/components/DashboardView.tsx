import React from 'react';
import {
  ArrowRight,
  Cpu,
  FolderKanban,
  HardDrive,
  MemoryStick,
  Monitor,
  RefreshCw,
  Trash2,
  Copy,
} from 'lucide-react';
import type { SystemSnapshot } from '../types/electron';
import type { NavTab } from './Sidebar';
import { formatBytes, formatUptime } from '../utils/format';
import { ProcessMonitorCard } from './ProcessMonitorCard';

interface DashboardViewProps {
  snapshot: SystemSnapshot | null;
  cpuHistory: number[];
  ramHistory: number[];
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onAnalyzePath: (mount: string) => void;
}

const RingGauge: React.FC<{ percent: number; color: string; label: string; sub: string }> = ({
  percent,
  color,
  label,
  sub,
}) => {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div style={{ position: 'relative', width: 112, height: 112, flexShrink: 0 }}>
      <svg width="112" height="112" viewBox="0 0 112 112">
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="var(--bg-subtle)"
          strokeWidth="10"
        />
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 56 56)"
          style={{ transition: 'stroke-dashoffset 0.4s ease' }}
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
        <span style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.1 }}>{label}</span>
        <span className="muted" style={{ fontSize: 11 }}>
          {sub}
        </span>
      </div>
    </div>
  );
};

const Sparkline: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const width = 260;
  const height = 56;
  const safeValues = values.length > 1 ? values : [0, values[0] || 0];
  const step = width / Math.max(1, safeValues.length - 1);

  const points = safeValues
    .map((v, i) => {
      const x = i * step;
      const y = height - (Math.max(0, Math.min(100, v)) / 100) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPoints = `0,${height} ${points} ${width},${height}`;

  return (
    <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <polygon points={areaPoints} fill={color} fillOpacity="0.12" />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  snapshot,
  cpuHistory,
  ramHistory,
  onRefresh,
  onNavigate,
  onAnalyzePath,
}) => {
  if (!snapshot) {
    return (
      <div className="empty-state">
        <RefreshCw size={24} className="spin" />
        <div>正在读取系统内存、CPU 与磁盘信息...</div>
      </div>
    );
  }

  const { memory, cpu, disks } = snapshot;
  const ramColor =
    memory.usagePercent > 85
      ? 'var(--danger)'
      : memory.usagePercent > 65
      ? 'var(--warning)'
      : 'var(--accent)';

  return (
    <div className="stack-md">
      {/* System Info Banner */}
      <div className="card row-between" style={{ padding: '14px 20px' }}>
        <div className="row" style={{ gap: 14 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 11,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Monitor size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 650, fontSize: 15 }}>
              {snapshot.hostname}{' '}
              <span className="badge badge-info" style={{ marginLeft: 6 }}>
                {snapshot.platform === 'darwin'
                  ? 'macOS'
                  : snapshot.platform === 'win32'
                  ? 'Windows'
                  : 'Linux'}{' '}
                ({snapshot.arch})
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {cpu.model} · {cpu.cores} 核心 · 已持续运行 {formatUptime(snapshot.uptimeSeconds)}
            </div>
          </div>
        </div>
        <button className="btn btn-sm" onClick={onRefresh}>
          <RefreshCw size={14} />
          立即刷新
        </button>
      </div>

      {/* RAM & CPU Telemetry */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <MemoryStick size={17} color="var(--accent)" />
              内存实时监控 (RAM)
            </div>
            <span className="muted" style={{ fontSize: 12 }}>
              总计 {formatBytes(memory.total, 1)}
            </span>
          </div>

          <div className="row" style={{ gap: 20 }}>
            <RingGauge
              percent={memory.usagePercent}
              color={ramColor}
              label={`${memory.usagePercent.toFixed(0)}%`}
              sub="已占用"
            />
            <div className="stack-sm" style={{ flex: 1, gap: 6 }}>
              <div className="row-between" style={{ fontSize: 13 }}>
                <span className="muted">实际已用</span>
                <strong>{formatBytes(memory.used, 2)}</strong>
              </div>
              <div className="row-between" style={{ fontSize: 13 }}>
                <span className="muted">可用内存</span>
                <strong style={{ color: 'var(--success)' }}>
                  {formatBytes(memory.available, 2)}
                </strong>
              </div>
              {memory.active !== undefined && (
                <>
                  <div
                    style={{
                      borderTop: '1px dashed var(--border)',
                      margin: '4px 0',
                    }}
                  />
                  <div className="grid-2" style={{ gap: 6, fontSize: 12 }}>
                    <div className="row-between">
                      <span className="muted">活跃</span>
                      <span>{formatBytes(memory.active, 1)}</span>
                    </div>
                    <div className="row-between">
                      <span className="muted">联动</span>
                      <span>{formatBytes(memory.wired || 0, 1)}</span>
                    </div>
                    <div className="row-between">
                      <span className="muted">已压缩</span>
                      <span>{formatBytes(memory.compressed || 0, 1)}</span>
                    </div>
                    <div className="row-between">
                      <span className="muted">文件缓存</span>
                      <span>{formatBytes(memory.cached || 0, 1)}</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
              近期内存趋势
            </div>
            <Sparkline values={ramHistory} color="#2563eb" />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Cpu size={17} color="#8b5cf6" />
              处理器实时负载 (CPU)
            </div>
            <span style={{ fontSize: 20, fontWeight: 700, color: '#8b5cf6' }}>
              {cpu.usagePercent.toFixed(1)}%
            </span>
          </div>

          <div className="stack-sm" style={{ marginBottom: 14 }}>
            <div className="progress-track" style={{ height: 12 }}>
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(100, cpu.usagePercent)}%`,
                  background: 'linear-gradient(90deg, #6366f1, #8b5cf6)',
                }}
              />
            </div>
            <div className="grid-3" style={{ gap: 10, marginTop: 6 }}>
              <div
                style={{
                  background: 'var(--bg-subtle)',
                  padding: '8px 10px',
                  borderRadius: 9,
                }}
              >
                <div className="muted" style={{ fontSize: 11.5 }}>
                  逻辑核心
                </div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{cpu.cores} 核</div>
              </div>
              <div
                style={{
                  background: 'var(--bg-subtle)',
                  padding: '8px 10px',
                  borderRadius: 9,
                }}
              >
                <div className="muted" style={{ fontSize: 11.5 }}>
                  1 分钟负载
                </div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{cpu.loadAvg[0] ?? 0}</div>
              </div>
              <div
                style={{
                  background: 'var(--bg-subtle)',
                  padding: '8px 10px',
                  borderRadius: 9,
                }}
              >
                <div className="muted" style={{ fontSize: 11.5 }}>
                  5 分钟负载
                </div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{cpu.loadAvg[1] ?? 0}</div>
              </div>
            </div>
          </div>

          <div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
              实时 CPU 曲线
            </div>
            <Sparkline values={cpuHistory} color="#8b5cf6" />
          </div>
        </div>
      </div>

      {/* Running Programs & Processes Monitor */}
      <ProcessMonitorCard onTerminated={onRefresh} />

      {/* Disk Volumes */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <HardDrive size={17} color="var(--success)" />
            磁盘与卷容量概览
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            共检测到 {disks.length} 个存储卷
          </span>
        </div>

        <div className="grid-2">
          {disks.map((disk) => {
            const barColor =
              disk.usagePercent > 88
                ? 'var(--danger)'
                : disk.usagePercent > 72
                ? 'var(--warning)'
                : 'var(--success)';
            return (
              <div
                key={disk.mount}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: '14px 16px',
                  background: 'var(--bg-app)',
                }}
              >
                <div className="row-between" style={{ marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 650 }}>
                      {disk.label}{' '}
                      {disk.isSystem && (
                        <span className="badge badge-neutral" style={{ marginLeft: 4 }}>
                          系统盘
                        </span>
                      )}
                    </div>
                    <div className="mono muted">{disk.mount}</div>
                  </div>
                  <button
                    className="btn btn-sm"
                    onClick={() => onAnalyzePath(disk.isSystem ? '' : disk.mount)}
                  >
                    分析空间
                    <ArrowRight size={13} />
                  </button>
                </div>

                <div className="progress-track" style={{ height: 10, marginBottom: 8 }}>
                  <div
                    className="progress-fill"
                    style={{ width: `${disk.usagePercent}%`, background: barColor }}
                  />
                </div>

                <div className="row-between" style={{ fontSize: 12.5 }}>
                  <span>
                    已用 <strong>{formatBytes(disk.used)}</strong> / {formatBytes(disk.total)} (
                    {disk.usagePercent}%)
                  </span>
                  <span style={{ color: 'var(--success)', fontWeight: 600 }}>
                    可用 {formatBytes(disk.free)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid-4">
        <button
          className="card"
          style={{ textAlign: 'left', cursor: 'pointer' }}
          onClick={() => onNavigate('cleaner')}
        >
          <div className="row" style={{ marginBottom: 8 }}>
            <Trash2 size={18} color="var(--accent)" />
            <strong>扫描可清理垃圾</strong>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            系统缓存、浏览器缓存、npm/pip/Xcode 与旧安装包
          </div>
        </button>

        <button
          className="card"
          style={{ textAlign: 'left', cursor: 'pointer' }}
          onClick={() => onNavigate('analyzer')}
        >
          <div className="row" style={{ marginBottom: 8 }}>
            <HardDrive size={18} color="#10b981" />
            <strong>空间占用可视化</strong>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            钻取大目录占比、文件类型分布与超大文件排行
          </div>
        </button>

        <button
          className="card"
          style={{ textAlign: 'left', cursor: 'pointer' }}
          onClick={() => onNavigate('duplicates')}
        >
          <div className="row" style={{ marginBottom: 8 }}>
            <Copy size={18} color="#f59e0b" />
            <strong>重复文件 & 空目录</strong>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            三级哈希极速去重，智能保留最新副本并清理空目录
          </div>
        </button>

        <button
          className="card"
          style={{ textAlign: 'left', cursor: 'pointer' }}
          onClick={() => onNavigate('organizer')}
        >
          <div className="row" style={{ marginBottom: 8 }}>
            <FolderKanban size={18} color="#8b5cf6" />
            <strong>一键智能整理</strong>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            本地规则 + AI 语义分类，强制预览且支持一键撤销
          </div>
        </button>
      </div>
    </div>
  );
};
