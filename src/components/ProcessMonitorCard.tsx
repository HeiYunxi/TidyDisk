import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shield,
  X,
  XCircle,
} from 'lucide-react';
import type { ProcessSnapshot } from '../types/electron';
import { formatBytes } from '../utils/format';

interface ProcessMonitorCardProps {
  onTerminated?: () => void;
}

interface PendingKillTarget {
  label: string;
  pids: number[];
  memoryBytes: number;
}

export const ProcessMonitorCard: React.FC<ProcessMonitorCardProps> = ({ onTerminated }) => {
  const [snapshot, setSnapshot] = useState<ProcessSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [viewMode, setViewMode] = useState<'apps' | 'processes'>('apps');
  const [sortBy, setSortBy] = useState<'memory' | 'cpu'>('memory');
  const [filter, setFilter] = useState('');
  const [expandedApps, setExpandedApps] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const [pendingKill, setPendingKill] = useState<PendingKillTarget | null>(null);
  const [forceKill, setForceKill] = useState(false);
  const [killing, setKilling] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(
    null
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await window.tidyApi.getRunningProcesses();
      setSnapshot(next);
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      void refresh();
    }, 3500);
    return () => clearInterval(timer);
  }, [paused, refresh]);

  useEffect(() => {
    if (!pendingKill) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !killing) {
        e.preventDefault();
        setPendingKill(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingKill, killing]);

  const filteredApps = useMemo(() => {
    if (!snapshot) return [];
    const q = filter.trim().toLowerCase();
    const list = snapshot.apps.filter((app) => {
      if (!q) return true;
      return (
        app.appName.toLowerCase().includes(q) ||
        app.pids.some((p) => String(p).includes(q)) ||
        app.processes.some((p) => p.name.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) =>
      sortBy === 'cpu'
        ? b.totalCpuPercent - a.totalCpuPercent || b.totalMemoryBytes - a.totalMemoryBytes
        : b.totalMemoryBytes - a.totalMemoryBytes || b.totalCpuPercent - a.totalCpuPercent
    );
  }, [snapshot, filter, sortBy]);

  const filteredProcs = useMemo(() => {
    if (!snapshot) return [];
    const q = filter.trim().toLowerCase();
    const list = snapshot.processes.filter((proc) => {
      if (!q) return true;
      return (
        proc.name.toLowerCase().includes(q) ||
        proc.appName.toLowerCase().includes(q) ||
        String(proc.pid).includes(q)
      );
    });
    return [...list].sort((a, b) =>
      sortBy === 'cpu'
        ? b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes
        : b.memoryBytes - a.memoryBytes || b.cpuPercent - a.cpuPercent
    );
  }, [snapshot, filter, sortBy]);

  const visibleApps = showAll ? filteredApps.slice(0, 80) : filteredApps.slice(0, 12);
  const visibleProcs = showAll ? filteredProcs.slice(0, 100) : filteredProcs.slice(0, 15);

  const toggleExpand = (appName: string) => {
    setExpandedApps((prev) => {
      const next = new Set(prev);
      if (next.has(appName)) next.delete(appName);
      else next.add(appName);
      return next;
    });
  };

  const handleConfirmKill = async () => {
    if (!pendingKill) return;
    setKilling(true);
    try {
      const res = await window.tidyApi.terminateProcesses(pendingKill.pids, forceKill);
      setPendingKill(null);
      setForceKill(false);
      if (res.terminatedCount > 0) {
        setNotice({
          type: res.failed.length > 0 ? 'warning' : 'success',
          text: `已结束 ${pendingKill.label}（${res.terminatedCount} 个进程）${
            res.failed.length > 0 ? `，${res.failed.length} 个因权限或保护跳过` : ''
          }`,
        });
        onTerminated?.();
      } else {
        setNotice({
          type: 'warning',
          text: res.failed[0]?.error || '未能结束该进程（可能权限不足或已退出）',
        });
      }
      setTimeout(() => void refresh(), 500);
    } finally {
      setKilling(false);
    }
  };

  return (
    <div className="card stack-sm" style={{ padding: 0, overflow: 'hidden' }}>
      {/* Card Header */}
      <div
        className="row-between"
        style={{
          padding: '14px 18px',
          borderBottom: '1px solid var(--border)',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="row" style={{ gap: 10 }}>
          <div className="card-title">
            <Activity size={17} color="#0ea5e9" />
            正在运行的程序与进程
          </div>
          {snapshot && (
            <span className="badge badge-neutral">
              {snapshot.totalApps} 个应用 · {snapshot.totalProcesses} 个进程
            </span>
          )}
        </div>

        <div className="row-wrap" style={{ gap: 8 }}>
          <div style={{ position: 'relative', width: 190 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              className="input"
              style={{ height: 30, paddingLeft: 30, paddingRight: 8, fontSize: 12.5 }}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="过滤程序名或 PID..."
            />
          </div>

          <div className="pill-tabs">
            <button
              className={`pill-tab ${viewMode === 'apps' ? 'active' : ''}`}
              onClick={() => setViewMode('apps')}
            >
              按应用汇总
            </button>
            <button
              className={`pill-tab ${viewMode === 'processes' ? 'active' : ''}`}
              onClick={() => setViewMode('processes')}
            >
              进程明细
            </button>
          </div>

          <div className="pill-tabs">
            <button
              className={`pill-tab ${sortBy === 'memory' ? 'active' : ''}`}
              onClick={() => setSortBy('memory')}
            >
              按内存
            </button>
            <button
              className={`pill-tab ${sortBy === 'cpu' ? 'active' : ''}`}
              onClick={() => setSortBy('cpu')}
            >
              按 CPU
            </button>
          </div>

          <button
            className="btn btn-sm"
            title={paused ? '恢复每 3.5 秒自动刷新' : '暂停自动刷新便于查看'}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? '已暂停' : '实时'}
          </button>

          <button
            className="btn btn-sm btn-icon"
            title="立即刷新"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {notice && (
        <div style={{ padding: '10px 16px 0' }}>
          <div className={`banner ${notice.type === 'success' ? 'banner-success' : 'banner-warning'}`}>
            <span>{notice.text}</span>
            <button className="btn btn-sm btn-ghost" onClick={() => setNotice(null)}>
              关闭
            </button>
          </div>
        </div>
      )}

      {/* App Grouped Table */}
      {viewMode === 'apps' && (
        <div style={{ overflowX: 'auto' }}>
          <table className="list-table">
            <thead>
              <tr>
                <th>应用程序</th>
                <th style={{ width: 90, textAlign: 'right' }}>进程数</th>
                <th style={{ width: 100, textAlign: 'right' }}>CPU 占用</th>
                <th style={{ width: 210 }}>内存占用</th>
                <th style={{ width: 92, textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleApps.map((app) => {
                const expanded = expandedApps.has(app.appName);
                const memHigh = app.memoryPercentOfTotal >= 15;
                const cpuHigh = app.totalCpuPercent >= 50;
                const killablePids = app.processes.filter((p) => !p.protected).map((p) => p.pid);

                return (
                  <React.Fragment key={app.appName}>
                    <tr>
                      <td style={{ maxWidth: 320 }}>
                        <div
                          className="row"
                          style={{ cursor: app.processCount > 1 ? 'pointer' : 'default', gap: 6 }}
                          onClick={() => app.processCount > 1 && toggleExpand(app.appName)}
                        >
                          {app.processCount > 1 ? (
                            expanded ? (
                              <ChevronDown size={15} className="muted" />
                            ) : (
                              <ChevronRight size={15} className="muted" />
                            )
                          ) : (
                            <span style={{ width: 15, display: 'inline-block' }} />
                          )}
                          <strong className="truncate">{app.appName}</strong>
                          {app.protected && (
                            <span
                              className="badge badge-neutral"
                              title="包含系统关键进程，受安全保护"
                            >
                              <Shield size={10} /> 系统
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="muted" style={{ textAlign: 'right' }}>
                        {app.processCount}
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          fontWeight: 600,
                          color: cpuHigh ? 'var(--danger)' : 'var(--text-primary)',
                        }}
                      >
                        {app.totalCpuPercent.toFixed(1)}%
                      </td>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <div className="progress-track" style={{ height: 7, flex: 1 }}>
                            <div
                              className="progress-fill"
                              style={{
                                width: `${Math.min(100, app.memoryPercentOfTotal * 2.5)}%`,
                                background: memHigh ? 'var(--warning)' : 'var(--accent)',
                              }}
                            />
                          </div>
                          <span
                            style={{
                              width: 78,
                              textAlign: 'right',
                              fontWeight: 650,
                              fontSize: 12.5,
                            }}
                          >
                            {formatBytes(app.totalMemoryBytes)}
                          </span>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {killablePids.length > 0 && !app.protected ? (
                          <button
                            className="btn btn-sm btn-ghost"
                            style={{ color: 'var(--danger)' }}
                            onClick={() =>
                              setPendingKill({
                                label: app.appName,
                                pids: killablePids,
                                memoryBytes: app.totalMemoryBytes,
                              })
                            }
                          >
                            <XCircle size={13} />
                            结束
                          </button>
                        ) : (
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            受保护
                          </span>
                        )}
                      </td>
                    </tr>

                    {expanded &&
                      app.processes.slice(0, 12).map((sub) => (
                        <tr
                          key={sub.pid}
                          style={{ background: 'var(--bg-app)', fontSize: 12 }}
                        >
                          <td style={{ paddingLeft: 40, maxWidth: 320 }}>
                            <div className="truncate">{sub.name}</div>
                            <div className="mono muted truncate">PID {sub.pid}</div>
                          </td>
                          <td className="muted" style={{ textAlign: 'right' }}>
                            子进程
                          </td>
                          <td style={{ textAlign: 'right' }}>{sub.cpuPercent.toFixed(1)}%</td>
                          <td style={{ textAlign: 'right', paddingRight: 12 }}>
                            {formatBytes(sub.memoryBytes)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {!sub.protected ? (
                              <button
                                className="btn btn-sm btn-ghost"
                                style={{ color: 'var(--danger)' }}
                                onClick={() =>
                                  setPendingKill({
                                    label: `${sub.name} (PID ${sub.pid})`,
                                    pids: [sub.pid],
                                    memoryBytes: sub.memoryBytes,
                                  })
                                }
                              >
                                结束
                              </button>
                            ) : (
                              <span className="muted">-</span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Raw Processes Table */}
      {viewMode === 'processes' && (
        <div style={{ overflowX: 'auto' }}>
          <table className="list-table">
            <thead>
              <tr>
                <th style={{ width: 78 }}>PID</th>
                <th>进程名称与路径</th>
                <th style={{ width: 90, textAlign: 'right' }}>CPU</th>
                <th style={{ width: 105, textAlign: 'right' }}>内存</th>
                <th style={{ width: 84, textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleProcs.map((proc) => (
                <tr key={proc.pid}>
                  <td className="mono muted">{proc.pid}</td>
                  <td style={{ maxWidth: 380 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <strong className="truncate">{proc.name}</strong>
                      {proc.protected && (
                        <span className="badge badge-neutral">系统</span>
                      )}
                    </div>
                    <div className="mono muted truncate">{proc.command}</div>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>
                    {proc.cpuPercent.toFixed(1)}%
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 650 }}>
                    {formatBytes(proc.memoryBytes)}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {!proc.protected ? (
                      <button
                        className="btn btn-sm btn-ghost"
                        style={{ color: 'var(--danger)' }}
                        onClick={() =>
                          setPendingKill({
                            label: `${proc.name} (PID ${proc.pid})`,
                            pids: [proc.pid],
                            memoryBytes: proc.memoryBytes,
                          })
                        }
                      >
                        结束
                      </button>
                    ) : (
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        受保护
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Expand / Collapse Footer */}
      {((viewMode === 'apps' && filteredApps.length > 12) ||
        (viewMode === 'processes' && filteredProcs.length > 15)) && (
        <div
          style={{
            padding: '10px 16px',
            borderTop: '1px solid var(--border)',
            textAlign: 'center',
          }}
        >
          <button className="btn btn-sm btn-ghost" onClick={() => setShowAll((s) => !s)}>
            {showAll
              ? '收起列表（仅显示前排高占用项）'
              : `展开查看更多（共 ${
                  viewMode === 'apps' ? filteredApps.length : filteredProcs.length
                } 项）`}
          </button>
        </div>
      )}

      {/* Terminate Confirmation Modal */}
      {pendingKill && (
        <div className="modal-backdrop" onClick={() => !killing && setPendingKill(null)}>
          <div className="modal-panel stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <div className="row">
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>确认结束正在运行的程序</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {pendingKill.label} · {pendingKill.pids.length} 个进程 · 占用{' '}
                    {formatBytes(pendingKill.memoryBytes)}
                  </div>
                </div>
              </div>
              <button
                className="btn btn-ghost btn-icon"
                onClick={() => setPendingKill(null)}
                disabled={killing}
              >
                <X size={16} />
              </button>
            </div>

            <div className="banner banner-warning">
              <span>结束程序可能导致该应用尚未保存的数据丢失，请确认后再执行。</span>
            </div>

            <label
              className="row"
              style={{
                cursor: 'pointer',
                fontSize: 13,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
              }}
            >
              <input
                type="checkbox"
                checked={forceKill}
                onChange={(e) => setForceKill(e.target.checked)}
              />
              <span>强制结束（SIGKILL / taskkill /F，用于卡死无响应的程序）</span>
            </label>

            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setPendingKill(null)} disabled={killing}>
                取消
              </button>
              <button
                className="btn btn-danger"
                onClick={() => void handleConfirmKill()}
                disabled={killing}
              >
                <XCircle size={15} />
                {killing ? '正在结束...' : forceKill ? '确认强制结束' : '确认结束进程'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
