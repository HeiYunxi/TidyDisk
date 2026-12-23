import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CleanerCategory,
  CleanExecutionResult,
  CleanScanSummary,
  DeleteMode,
  DevJunkProjectItem,
} from '../types/electron';
import {
  CLEANER_CATEGORY_LABELS,
  formatBytes,
  formatDurationMs,
  RISK_META,
} from '../utils/format';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface CleanerViewProps {
  deleteMode: DeleteMode;
  onChangeDeleteMode: (mode: DeleteMode) => void;
  onCleaned: () => void;
}

export const CleanerView: React.FC<CleanerViewProps> = ({
  deleteMode,
  onChangeDeleteMode,
  onCleaned,
}) => {
  const [subTab, setSubTab] = useState<'rules' | 'dev'>('rules');
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<CleanScanSummary | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CleanerCategory | 'all'>('all');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [expandedRules, setExpandedRules] = useState<Set<string>>(new Set());

  // Dev workspace junk scanner
  const [devRoot, setDevRoot] = useState('');
  const [devScanning, setDevScanning] = useState(false);
  const [devItems, setDevItems] = useState<DevJunkProjectItem[]>([]);
  const [selectedDevPaths, setSelectedDevPaths] = useState<Set<string>>(new Set());

  // Delete confirmation & feedback
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [lastResult, setLastResult] = useState<CleanExecutionResult | null>(null);

  const handleScanRules = async () => {
    setScanning(true);
    setLastResult(null);
    try {
      const res = await window.tidyApi.scanCleanable();
      setScanResult(res);
      // Safely auto-select ONLY `safe` risk entries by default
      const defaults = new Set<string>();
      for (const rule of res.rules) {
        if (rule.risk === 'safe') {
          for (const entry of rule.entries) {
            defaults.add(entry.path);
          }
        }
      }
      setSelectedPaths(defaults);
    } finally {
      setScanning(false);
    }
  };

  const handlePickAndScanDev = async () => {
    const picked = await window.tidyApi.selectFolder(devRoot || undefined);
    if (!picked) return;
    setDevRoot(picked);
    setDevScanning(true);
    setLastResult(null);
    try {
      const items = await window.tidyApi.scanDevJunk(picked);
      setDevItems(items);
      setSelectedDevPaths(new Set());
    } finally {
      setDevScanning(false);
    }
  };

  const visibleRules = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.rules.filter(
      (r) => categoryFilter === 'all' || r.category === categoryFilter
    );
  }, [scanResult, categoryFilter]);

  const selectedStats = useMemo(() => {
    if (subTab === 'rules') {
      if (!scanResult) return { paths: [] as string[], bytes: 0 };
      const paths: string[] = [];
      let bytes = 0;
      for (const rule of scanResult.rules) {
        for (const e of rule.entries) {
          if (selectedPaths.has(e.path)) {
            paths.push(e.path);
            bytes += e.size;
          }
        }
      }
      return { paths, bytes };
    } else {
      const paths: string[] = [];
      let bytes = 0;
      for (const item of devItems) {
        if (selectedDevPaths.has(item.path)) {
          paths.push(item.path);
          bytes += item.size;
        }
      }
      return { paths, bytes };
    }
  }, [subTab, scanResult, selectedPaths, devItems, selectedDevPaths]);

  const toggleRuleSelection = (ruleId: string, checked: boolean) => {
    const rule = scanResult?.rules.find((r) => r.ruleId === ruleId);
    if (!rule) return;
    const next = new Set(selectedPaths);
    for (const e of rule.entries) {
      if (checked) next.add(e.path);
      else next.delete(e.path);
    }
    setSelectedPaths(next);
  };

  const toggleEntrySelection = (entryPath: string) => {
    const next = new Set(selectedPaths);
    if (next.has(entryPath)) next.delete(entryPath);
    else next.add(entryPath);
    setSelectedPaths(next);
  };

  const toggleExpand = (ruleId: string) => {
    const next = new Set(expandedRules);
    if (next.has(ruleId)) next.delete(ruleId);
    else next.add(ruleId);
    setExpandedRules(next);
  };

  const handleConfirmDelete = async () => {
    setCleaning(true);
    try {
      const res = await window.tidyApi.executeCleanup(selectedStats.paths, deleteMode);
      setLastResult(res);
      setConfirmOpen(false);
      onCleaned();
      // Re-scan current view to reflect newly freed space
      if (subTab === 'rules') {
        await handleScanRules();
      } else if (devRoot) {
        const refreshed = await window.tidyApi.scanDevJunk(devRoot);
        setDevItems(refreshed);
        setSelectedDevPaths(new Set());
      }
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="stack-md">
      {/* Header Controls */}
      <div className="card row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="pill-tabs">
          <button
            className={`pill-tab ${subTab === 'rules' ? 'active' : ''}`}
            onClick={() => setSubTab('rules')}
          >
            系统与软件缓存
          </button>
          <button
            className={`pill-tab ${subTab === 'dev' ? 'active' : ''}`}
            onClick={() => setSubTab('dev')}
          >
            项目构建产物 (node_modules / target)
          </button>
        </div>

        <div className="row" style={{ gap: 12 }}>
          <div
            className="row"
            style={{
              padding: '5px 10px',
              borderRadius: 9,
              background: deleteMode === 'permanent' ? 'var(--danger-soft)' : 'var(--bg-subtle)',
              fontSize: 12.5,
            }}
          >
            {deleteMode === 'permanent' ? (
              <ShieldAlert size={15} color="var(--danger)" />
            ) : (
              <ShieldCheck size={15} color="var(--success)" />
            )}
            <span>{deleteMode === 'permanent' ? '彻底删除（需二次确认）' : '安全移入废纸篓'}</span>
            <button
              className={`switch danger ${deleteMode === 'permanent' ? 'on' : ''}`}
              title="切换彻底删除模式"
              onClick={() =>
                onChangeDeleteMode(deleteMode === 'trash' ? 'permanent' : 'trash')
              }
            />
          </div>

          {subTab === 'rules' ? (
            <button
              className="btn btn-primary"
              onClick={handleScanRules}
              disabled={scanning}
            >
              <RefreshCw size={15} className={scanning ? 'spin' : ''} />
              {scanning ? '正在扫描...' : scanResult ? '重新扫描' : '开始扫描可清理项'}
            </button>
          ) : (
            <button
              className="btn btn-primary"
              onClick={handlePickAndScanDev}
              disabled={devScanning}
            >
              <FolderSearch size={15} />
              {devScanning ? '正在扫描目录...' : '选择代码目录扫描'}
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {lastResult && (
        <div
          className={`banner ${
            lastResult.failed.length > 0 ? 'banner-warning' : 'banner-success'
          }`}
        >
          <div className="row">
            <CheckCircle2 size={17} />
            <span>
              清理完成（{lastResult.mode === 'trash' ? '已移入废纸篓' : '已彻底删除'}）：成功清理{' '}
              <strong>{lastResult.deletedCount}</strong> 项，共释放{' '}
              <strong>{formatBytes(lastResult.freedBytes)}</strong>
              {lastResult.failed.length > 0
                ? `（${lastResult.failed.length} 项因权限或正被占用跳过）`
                : ''}
            </span>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={() => setLastResult(null)}>
            关闭
          </button>
        </div>
      )}

      {/* Rules Sub-tab */}
      {subTab === 'rules' && (
        <>
          {!scanResult && !scanning && (
            <div className="card empty-state">
              <Sparkles size={34} color="var(--accent)" />
              <div style={{ fontWeight: 650, fontSize: 16, color: 'var(--text-primary)' }}>
                一键体检可清理缓存与冗余文件
              </div>
              <div style={{ maxWidth: 460, fontSize: 13 }}>
                自动适配当前操作系统（macOS / Windows），扫描系统临时缓存、Chrome/Edge
                浏览器缓存、npm/pip/Homebrew/Xcode 构建缓存与下载目录旧安装包，并按风险级别分组。
              </div>
              <button
                className="btn btn-primary"
                style={{ marginTop: 8 }}
                onClick={handleScanRules}
              >
                立即开始扫描
              </button>
            </div>
          )}

          {scanning && (
            <div className="card empty-state">
              <RefreshCw size={28} className="spin" color="var(--accent)" />
              <div>正在深度扫描系统、浏览器与开发工具缓存...</div>
            </div>
          )}

          {scanResult && !scanning && (
            <>
              {/* Summary Bar */}
              <div className="card row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
                <div className="row" style={{ gap: 20 }}>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      共发现可清理空间
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 750, color: 'var(--accent)' }}>
                      {formatBytes(scanResult.totalSize)}
                    </div>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      已勾选待清理
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 750 }}>
                      {formatBytes(selectedStats.bytes)}{' '}
                      <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>
                        ({selectedStats.paths.length} 项)
                      </span>
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    扫描耗时 {formatDurationMs(scanResult.durationMs)}
                  </div>
                </div>

                <button
                  className={`btn ${deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'}`}
                  disabled={selectedStats.paths.length === 0}
                  onClick={() => setConfirmOpen(true)}
                >
                  <Trash2 size={15} />
                  {deleteMode === 'permanent' ? '彻底删除所选' : '安全移入废纸篓'} (
                  {formatBytes(selectedStats.bytes)})
                </button>
              </div>

              {/* Category Filter */}
              <div className="row-wrap">
                <button
                  className={`btn btn-sm ${categoryFilter === 'all' ? 'btn-primary' : ''}`}
                  onClick={() => setCategoryFilter('all')}
                >
                  全部 ({scanResult.rules.length})
                </button>
                {(Object.keys(CLEANER_CATEGORY_LABELS) as CleanerCategory[]).map((cat) => {
                  const count = scanResult.rules.filter((r) => r.category === cat).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={cat}
                      className={`btn btn-sm ${categoryFilter === cat ? 'btn-primary' : ''}`}
                      onClick={() => setCategoryFilter(cat)}
                    >
                      {CLEANER_CATEGORY_LABELS[cat]} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Rule Cards */}
              <div className="stack-sm">
                {visibleRules.map((rule) => {
                  const riskInfo = RISK_META[rule.risk];
                  const isExpanded = expandedRules.has(rule.ruleId);
                  const selectedInRule = rule.entries.filter((e) =>
                    selectedPaths.has(e.path)
                  ).length;
                  const allSelected =
                    rule.entries.length > 0 && selectedInRule === rule.entries.length;

                  return (
                    <div key={rule.ruleId} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                      <div
                        className="row-between"
                        style={{ padding: '14px 18px', cursor: 'pointer' }}
                        onClick={() => toggleExpand(rule.ruleId)}
                      >
                        <div className="row" style={{ gap: 12, minWidth: 0, flex: 1 }}>
                          <input
                            type="checkbox"
                            checked={allSelected}
                            disabled={rule.entries.length === 0}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              toggleRuleSelection(rule.ruleId, e.target.checked)
                            }
                          />
                          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          <div style={{ minWidth: 0 }}>
                            <div className="row-wrap">
                              <strong style={{ fontSize: 14 }}>{rule.name}</strong>
                              <span className={`badge ${riskInfo.badgeClass}`} title={riskInfo.tip}>
                                {riskInfo.label}
                              </span>
                              <span className="badge badge-neutral">
                                {CLEANER_CATEGORY_LABELS[rule.category]}
                              </span>
                            </div>
                            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                              {rule.description}
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 12 }}>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: 15,
                              color: rule.totalSize > 0 ? 'var(--text-primary)' : 'var(--text-muted)',
                            }}
                          >
                            {formatBytes(rule.totalSize)}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {rule.itemCount === 0
                              ? '当前干净'
                              : `已选 ${selectedInRule} / ${rule.itemCount} 项`}
                          </div>
                        </div>
                      </div>

                      {isExpanded && rule.entries.length > 0 && (
                        <div
                          style={{
                            borderTop: '1px solid var(--border)',
                            maxHeight: 280,
                            overflowY: 'auto',
                          }}
                        >
                          <table className="list-table">
                            <tbody>
                              {rule.entries.slice(0, 120).map((entry) => (
                                <tr key={entry.path}>
                                  <td style={{ width: 34 }}>
                                    <input
                                      type="checkbox"
                                      checked={selectedPaths.has(entry.path)}
                                      onChange={() => toggleEntrySelection(entry.path)}
                                    />
                                  </td>
                                  <td style={{ maxWidth: 420 }}>
                                    <div className="truncate" style={{ fontWeight: 500 }}>
                                      {entry.name}
                                    </div>
                                    <div className="mono muted truncate">{entry.path}</div>
                                  </td>
                                  <td style={{ width: 110, textAlign: 'right', fontWeight: 600 }}>
                                    {formatBytes(entry.size)}
                                  </td>
                                  <td style={{ width: 44, textAlign: 'right' }}>
                                    <button
                                      className="btn btn-ghost btn-icon"
                                      title="在文件夹中显示"
                                      onClick={() => window.tidyApi.showItemInFolder(entry.path)}
                                    >
                                      <FolderOpen size={14} />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* Dev Junk Sub-tab */}
      {subTab === 'dev' && (
        <div className="card stack-md">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="card-title">
                <Code2 size={17} color="var(--accent)" />
                开发者工作区构建垃圾扫描
              </div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {devRoot
                  ? `当前扫描目录：${devRoot}`
                  : '选择你的代码仓库根目录，快速找出占据数十 GB 的 node_modules、target、.next、dist、.venv 等目录'}
              </div>
            </div>
            {devItems.length > 0 && (
              <button
                className={`btn ${deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'}`}
                disabled={selectedStats.paths.length === 0}
                onClick={() => setConfirmOpen(true)}
              >
                <Trash2 size={15} />
                清理所选 ({formatBytes(selectedStats.bytes)})
              </button>
            )}
          </div>

          {devItems.length === 0 && !devScanning && (
            <div className="empty-state">
              <Code2 size={30} />
              <div>点击右上角“选择代码目录扫描”以查找历史项目的构建缓存目录</div>
            </div>
          )}

          {devScanning && (
            <div className="empty-state">
              <RefreshCw size={26} className="spin" />
              <div>正在遍历项目目录并计算体积...</div>
            </div>
          )}

          {devItems.length > 0 && !devScanning && (
            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>
                      <input
                        type="checkbox"
                        checked={
                          devItems.length > 0 && selectedDevPaths.size === devItems.length
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedDevPaths(new Set(devItems.map((i) => i.path)));
                          } else {
                            setSelectedDevPaths(new Set());
                          }
                        }}
                      />
                    </th>
                    <th>所属项目</th>
                    <th>类型</th>
                    <th>路径</th>
                    <th style={{ textAlign: 'right' }}>占用体积</th>
                    <th style={{ width: 48 }} />
                  </tr>
                </thead>
                <tbody>
                  {devItems.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedDevPaths.has(item.path)}
                          onChange={() => {
                            const next = new Set(selectedDevPaths);
                            if (next.has(item.path)) next.delete(item.path);
                            else next.add(item.path);
                            setSelectedDevPaths(next);
                          }}
                        />
                      </td>
                      <td style={{ fontWeight: 600 }}>{item.projectName}</td>
                      <td>
                        <span className="badge badge-info">{item.kind}</span>
                      </td>
                      <td style={{ maxWidth: 360 }}>
                        <div className="mono muted truncate">{item.path}</div>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        {formatBytes(item.size)}
                      </td>
                      <td>
                        <button
                          className="btn btn-ghost btn-icon"
                          title="在文件夹中显示"
                          onClick={() => window.tidyApi.showItemInFolder(item.path)}
                        >
                          <FolderOpen size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDeleteModal
        open={confirmOpen}
        mode={deleteMode}
        itemCount={selectedStats.paths.length}
        totalBytes={selectedStats.bytes}
        samplePaths={selectedStats.paths}
        busy={cleaning}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
