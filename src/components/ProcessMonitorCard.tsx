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

function getAppInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.slice(0, 2);
  }
  return cleaned.slice(0, 2);
}

const AppIconBadge: React.FC<{
  name: string;
  iconDataUrl?: string;
  isProtected?: boolean;
}> = ({ name, iconDataUrl, isProtected }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconDataUrl]);

  if (iconDataUrl && !imgFailed) {
    return (
      <img
        src={iconDataUrl}
        alt=""
        aria-hidden="true"
        className="proc-app-icon"
        draggable={false}
        onError={() => setImgFailed(true)}
      />
    );
  }

  return (
    <span className={`proc-avatar ${isProtected ? 'protected' : ''}`} aria-hidden="true">
      {getAppInitials(name)}
    </span>
  );
};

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
    <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
      {/* Card Header */}
      <div
        className="row-between"
        style={{
          padding: '15px 18px',
          borderBottom: '1px solid var(--border)',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="row" style={{ gap: 10 }}>
          <div className="card-title">
            <span className="icon-well icon-well-sm icon-well-cyan">
              <Activity size={15} />
            </span>
            <span>正在运行的程序与进程</span>
          </div>
          {snapshot && (
            <span className="badge badge-neutral tabular-nums">
              {snapshot.totalApps} 个应用 · {snapshot.totalProcesses} 个进程
            </span>
          )}
        </div>

        <div className="row-wrap" style={{ gap: 8 }}>
          <div style={{ position: 'relative', width: 204 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              className="input"
              style={{
                height: 30,
                paddingLeft: 30,
                paddingRight: filter ? 26 : 10,
                fontSize: 12.5,
              }}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="过滤程序名或 PID..."
              aria-label="过滤程序名或 PID"
            />
            {filter && (
              <button
                type="button"
                aria-label="清空过滤条件"
                onClick={() => setFilter('')}
                style={{
                  position: 'absolute',
                  right: 6,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 2,
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="pill-tabs" role="tablist" aria-label="进程视图模式">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'apps'}
              className={`pill-tab ${viewMode === 'apps' ? 'active' : ''}`}
              onClick={() => setViewMode('apps')}
            >
              按应用汇总
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'processes'}
              className={`pill-tab ${viewMode === 'processes' ? 'active' : ''}`}
              onClick={() => setViewMode('processes')}
            >
              进程明细
            </button>
          </div>

          <div className="pill-tabs" role="tablist" aria-label="进程排序方式">
            <button
              type="button"
              role="tab"
              aria-selected={sortBy === 'memory'}
              className={`pill-tab ${sortBy === 'memory' ? 'active' : ''}`}
              onClick={() => setSortBy('memory')}
            >
              按内存
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sortBy === 'cpu'}
              className={`pill-tab ${sortBy === 'cpu' ? 'active' : ''}`}
              onClick={() => setSortBy('cpu')}
            >
              按 CPU
            </button>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            title={paused ? '恢复每 3.5 秒自动刷新' : '暂停自动刷新便于查看'}
            onClick={() => setPaused((p) => !p)}
          >
            <span
              className={`status-dot ${paused ? 'status-dot-muted' : 'status-dot-live'}`}
              style={{ width: 6, height: 6 }}
            />
            {paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{paused ? '已暂停' : '实时'}</span>
          </button>

          <button
            type="button"
            className="btn btn-sm btn-icon"
            title="立即刷新"
            aria-label="立即刷新进程列表"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {notice && (
        <div style={{ padding: '12px 18px 0' }}>
          <div className={`banner ${notice.type === 'success' ? 'banner-success' : 'banner-warning'}`}>
            <span>{notice.text}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNotice(null)}>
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
                <th style={{ width: 84, textAlign: 'right' }}>进程数</th>
                <th style={{ width: 128, textAlign: 'right' }}>CPU 占用</th>
                <th style={{ width: 220 }}>内存占用</th>
                <th style={{ width: 92, textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleApps.map((app) => {
                const expanded = expandedApps.has(app.appName);
                const memHigh = app.memoryPercentOfTotal >= 15;
                const cpuHigh = app.totalCpuPercent >= 50;
                const cpuBarColor = cpuHigh
                  ? 'var(--danger)'
                  : app.totalCpuPercent >= 20
                  ? 'var(--warning)'
                  : 'var(--violet)';
                const killablePids = app.processes.filter((p) => !p.protected).map((p) => p.pid);

                return (
                  <React.Fragment key={app.appName}>
                    <tr>
                      <td style={{ maxWidth: 340 }}>
                        <div
                          className="row"
                          style={{ cursor: app.processCount > 1 ? 'pointer' : 'default', gap: 8 }}
                          onClick={() => app.processCount > 1 && toggleExpand(app.appName)}
                        >
                          {app.processCount > 1 ? (
                            expanded ? (
                              <ChevronDown size={14} className="muted" />
                            ) : (
                              <ChevronRight size={14} className="muted" />
                            )
                          ) : (
                            <span style={{ width: 14, display: 'inline-block' }} />
                          )}
                          <AppIconBadge
                            name={app.appName}
                            iconDataUrl={app.iconDataUrl}
                            isProtected={app.protected}
                          />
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
                      <td>
                        <div className="proc-cpu-cell">
                          <div className="proc-mini-bar" aria-hidden="true">
                            <div
                              className="proc-mini-fill"
                              style={{
                                width: `${Math.min(100, app.totalCpuPercent)}%`,
                                background: cpuBarColor,
                              }}
                            />
                          </div>
                          <span
                            style={{
                              width: 48,
                              textAlign: 'right',
                              fontWeight: 600,
                              color: cpuHigh ? 'var(--danger)' : 'var(--text-primary)',
                            }}
                          >
                            {app.totalCpuPercent.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <div className="progress-track" style={{ height: 6, flex: 1 }}>
                            <div
                              className="progress-fill"
                              style={{
                                width: `${Math.min(100, app.memoryPercentOfTotal * 2.5)}%`,
                                background: memHigh
                                  ? 'linear-gradient(90deg, #f59e0b, #d97706)'
                                  : 'linear-gradient(90deg, #4f46e5, #7c3aed)',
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
                            type="button"
                            className="btn btn-sm btn-ghost proc-kill-btn"
                            onClick={() =>
                              setPendingKill({
                                label: app.appName,
                                pids: killablePids,
                                memoryBytes: app.totalMemoryBytes,
                              })
                            }
                          >
                            <XCircle size={13} />
                            <span>结束</span>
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
                          <td style={{ paddingLeft: 56, maxWidth: 340 }}>
                            <div className="truncate">{sub.name}</div>
                            <div className="mono muted truncate">PID {sub.pid}</div>
                          </td>
                          <td className="muted" style={{ textAlign: 'right' }}>
                            子进程
                          </td>
                          <td style={{ textAlign: 'right' }}>{sub.cpuPercent.toFixed(1)}%</td>
                          <td style={{ textAlign: 'right', paddingRight: 14 }}>
                            {formatBytes(sub.memoryBytes)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {!sub.protected ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost proc-kill-btn"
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
                <th style={{ width: 82 }}>PID</th>
                <th>进程名称与路径</th>
                <th style={{ width: 118, textAlign: 'right' }}>CPU</th>
                <th style={{ width: 108, textAlign: 'right' }}>内存</th>
                <th style={{ width: 86, textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleProcs.map((proc) => (
                <tr key={proc.pid}>
                  <td className="mono muted">{proc.pid}</td>
                  <td style={{ maxWidth: 380 }}>
                    <div className="row" style={{ gap: 9 }}>
                      <AppIconBadge
                        name={proc.appName || proc.name}
                        iconDataUrl={proc.iconDataUrl}
                        isProtected={proc.protected}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <strong className="truncate">{proc.name}</strong>
                          {proc.protected && <span className="badge badge-neutral">系统</span>}
                        </div>
                        <div className="mono muted truncate">{proc.command}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="proc-cpu-cell">
                      <div className="proc-mini-bar" aria-hidden="true">
                        <div
                          className="proc-mini-fill"
                          style={{
                            width: `${Math.min(100, proc.cpuPercent)}%`,
                            background: proc.cpuPercent >= 50 ? 'var(--danger)' : 'var(--violet)',
                          }}
                        />
                      </div>
                      <span style={{ width: 46, textAlign: 'right', fontWeight: 600 }}>
                        {proc.cpuPercent.toFixed(1)}%
                      </span>
                    </div>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 650 }}>
                    {formatBytes(proc.memoryBytes)}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {!proc.protected ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost proc-kill-btn"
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
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setShowAll((s) => !s)}
          >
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
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="proc-kill-title"
          onClick={() => !killing && setPendingKill(null)}
        >
          <div className="modal-panel stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <div className="row" style={{ gap: 12 }}>
                <div className="icon-well icon-well-danger">
                  <AlertTriangle size={19} />
                </div>
                <div>
                  <div id="proc-kill-title" style={{ fontWeight: 700, fontSize: 15 }}>
                    确认结束正在运行的程序
                  </div>
                  <div className="muted tabular-nums" style={{ fontSize: 12, marginTop: 2 }}>
                    {pendingKill.label} · {pendingKill.pids.length} 个进程 · 占用{' '}
                    {formatBytes(pendingKill.memoryBytes)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="关闭弹窗"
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
                padding: '9px 12px',
                borderRadius: 9,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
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
              <button
                type="button"
                className="btn"
                onClick={() => setPendingKill(null)}
                disabled={killing}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleConfirmKill()}
                disabled={killing}
              >
                <XCircle size={15} />
                <span>
                  {killing ? '正在结束...' : forceKill ? '确认强制结束' : '确认结束进程'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
