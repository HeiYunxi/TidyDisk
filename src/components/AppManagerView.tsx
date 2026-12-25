import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  FolderOpen,
  Lock,
  Power,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppLeftoverCategory,
  AppLeftoverItem,
  AppLeftoverScanResult,
  DeleteMode,
  InstalledAppInfo,
  StartupItem,
} from '../types/electron';
import { formatBytes } from '../utils/format';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { useToast } from './ToastProvider';

interface AppManagerViewProps {
  deleteMode: DeleteMode;
  onCleaned: () => void;
  onOpenInTerminal?: (cwd?: string, command?: string, runImmediately?: boolean) => void;
}

type SubTab = 'apps' | 'startup';
type AppSortBy = 'size' | 'name' | 'modified';
type StartupFilter = 'all' | 'user' | 'system';

interface PendingDeleteAction {
  kind: 'uninstall' | 'leftovers' | 'startup';
  paths: string[];
  totalBytes: number;
  label: string;
  appId?: string;
}

const LEFTOVER_CATEGORY_META: Record<
  AppLeftoverCategory,
  { label: string; className: string }
> = {
  support: { label: '支持文件', className: 'badge badge-info' },
  cache: { label: '缓存', className: 'badge badge-moderate' },
  preferences: { label: '配置', className: 'badge appmgr-badge-cyan' },
  container: { label: '容器', className: 'badge badge-safe' },
  logs: { label: '日志', className: 'badge badge-neutral' },
  state: { label: '状态', className: 'badge badge-neutral' },
  other: { label: '其他', className: 'badge badge-neutral' },
};

function formatShortDate(ts: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getAppInitials(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '?';
  const words = trimmed.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

function isFileBackedPath(targetPath: string): boolean {
  if (!targetPath) return false;
  const upper = targetPath.toUpperCase();
  return !upper.startsWith('HKCU\\') && !upper.startsWith('HKLM\\');
}

export const AppManagerView: React.FC<AppManagerViewProps> = ({
  deleteMode,
  onCleaned,
  onOpenInTerminal,
}) => {
  const toast = useToast();

  const [subTab, setSubTab] = useState<SubTab>('apps');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<AppSortBy>('size');
  const [startupFilter, setStartupFilter] = useState<StartupFilter>('all');

  // Installed apps state
  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);

  // Leftover scan state
  const [leftoverResult, setLeftoverResult] = useState<AppLeftoverScanResult | null>(null);
  const [leftoversLoading, setLeftoversLoading] = useState(false);
  const [selectedLeftoverPaths, setSelectedLeftoverPaths] = useState<Set<string>>(new Set());
  const leftoverScanSeqRef = useRef(0);

  // Startup items state
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [startupLoading, setStartupLoading] = useState(false);
  const [togglingStartupId, setTogglingStartupId] = useState<string | null>(null);

  // Deletion modal state
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteAction | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadApps = useCallback(async () => {
    setAppsLoading(true);
    try {
      const list = await window.tidyApi.listInstalledApps();
      setApps(list);
      setSelectedAppId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      toast.error(`读取应用列表失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAppsLoading(false);
    }
  }, [toast]);

  const loadStartupItems = useCallback(async () => {
    setStartupLoading(true);
    try {
      const list = await window.tidyApi.listStartupItems();
      setStartupItems(list);
    } catch (err) {
      toast.error(`读取开机自启项失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStartupLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadApps();
    void loadStartupItems();
  }, [loadApps, loadStartupItems]);

  const selectedApp = useMemo(
    () => apps.find((a) => a.id === selectedAppId) || null,
    [apps, selectedAppId]
  );

  const scanLeftoversForApp = useCallback(
    async (app: InstalledAppInfo) => {
      const seq = ++leftoverScanSeqRef.current;
      setLeftoversLoading(true);
      setLeftoverResult(null);
      setSelectedLeftoverPaths(new Set());

      try {
        const res = await window.tidyApi.scanAppLeftovers({
          id: app.id,
          name: app.name,
          bundleId: app.bundleId,
          appPath: app.appPath,
        });
        if (seq !== leftoverScanSeqRef.current) return;
        setLeftoverResult(res);
        setSelectedLeftoverPaths(new Set(res.leftovers.map((item) => item.path)));
      } catch (err) {
        if (seq !== leftoverScanSeqRef.current) return;
        toast.error(`扫描残留失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (seq === leftoverScanSeqRef.current) {
          setLeftoversLoading(false);
        }
      }
    },
    [toast]
  );

  useEffect(() => {
    if (!selectedApp) {
      setLeftoverResult(null);
      setSelectedLeftoverPaths(new Set());
      return;
    }
    void scanLeftoversForApp(selectedApp);
  }, [selectedApp, scanLeftoversForApp]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? apps.filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            (a.bundleId && a.bundleId.toLowerCase().includes(q)) ||
            a.appPath.toLowerCase().includes(q)
        )
      : [...apps];

    list.sort((a, b) => {
      if (sortBy === 'size') return b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name);
      if (sortBy === 'modified') return b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [apps, searchQuery, sortBy]);

  const totalAppBytes = useMemo(
    () => filteredApps.reduce((acc, app) => acc + app.sizeBytes, 0),
    [filteredApps]
  );

  const filteredStartupItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return startupItems.filter((item) => {
      if (startupFilter !== 'all' && item.scope !== startupFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.sourcePath.toLowerCase().includes(q) ||
        (item.programPath && item.programPath.toLowerCase().includes(q))
      );
    });
  }, [startupItems, startupFilter, searchQuery]);

  const enabledStartupCount = useMemo(
    () => startupItems.filter((i) => i.enabled).length,
    [startupItems]
  );

  const leftovers = leftoverResult?.leftovers || [];
  const allLeftoversSelected =
    leftovers.length > 0 && selectedLeftoverPaths.size === leftovers.length;

  const selectedLeftoverBytes = useMemo(
    () =>
      leftovers.reduce(
        (acc, item) => (selectedLeftoverPaths.has(item.path) ? acc + item.sizeBytes : acc),
        0
      ),
    [leftovers, selectedLeftoverPaths]
  );

  const toggleLeftoverSelection = (targetPath: string) => {
    setSelectedLeftoverPaths((prev) => {
      const next = new Set(prev);
      if (next.has(targetPath)) {
        next.delete(targetPath);
      } else {
        next.add(targetPath);
      }
      return next;
    });
  };

  const toggleAllLeftovers = () => {
    if (allLeftoversSelected) {
      setSelectedLeftoverPaths(new Set());
    } else {
      setSelectedLeftoverPaths(new Set(leftovers.map((item) => item.path)));
    }
  };

  const handleRequestFullUninstall = () => {
    if (!selectedApp || selectedApp.isSystemProtected || !selectedApp.appPath) return;
    const leftoverPaths = leftovers
      .filter((item) => selectedLeftoverPaths.has(item.path))
      .map((item) => item.path);
    const paths = [selectedApp.appPath, ...leftoverPaths];
    setPendingDelete({
      kind: 'uninstall',
      paths,
      totalBytes: selectedApp.sizeBytes + selectedLeftoverBytes,
      label: selectedApp.name,
      appId: selectedApp.id,
    });
  };

  const handleRequestCleanLeftovers = () => {
    if (!selectedApp || selectedLeftoverPaths.size === 0) return;
    const paths = leftovers
      .filter((item) => selectedLeftoverPaths.has(item.path))
      .map((item) => item.path);
    setPendingDelete({
      kind: 'leftovers',
      paths,
      totalBytes: selectedLeftoverBytes,
      label: `${selectedApp.name} 关联残留`,
      appId: selectedApp.id,
    });
  };

  const handleRequestDeleteStartup = (item: StartupItem) => {
    if (!item.canDelete || !isFileBackedPath(item.sourcePath)) return;
    setPendingDelete({
      kind: 'startup',
      paths: [item.sourcePath],
      totalBytes: 0,
      label: item.name,
    });
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const result = await window.tidyApi.executeCleanup(pendingDelete.paths, deleteMode);
      const actionText = deleteMode === 'permanent' ? '已彻底删除' : '已移入废纸篓';

      if (result.deletedCount > 0 && result.failed.length === 0) {
        toast.success(
          `${actionText} ${result.deletedCount} 项，释放 ${formatBytes(result.freedBytes)}`
        );
      } else if (result.deletedCount > 0 && result.failed.length > 0) {
        toast.warning(
          `完成 ${result.deletedCount} 项，${result.failed.length} 项失败：${result.failed[0].error}`
        );
      } else if (result.failed.length > 0) {
        toast.error(`清理失败：${result.failed[0].error}`);
      }

      if (result.deletedCount > 0) {
        onCleaned();
      }

      if (pendingDelete.kind === 'uninstall') {
        const failedSet = new Set(result.failed.map((f) => f.path.toLowerCase()));
        const appPathLower = (selectedApp?.appPath || '').toLowerCase();
        const appRemoved = result.deletedCount > 0 && !failedSet.has(appPathLower);

        if (appRemoved && pendingDelete.appId) {
          setApps((prev) => {
            const next = prev.filter((a) => a.id !== pendingDelete.appId);
            setSelectedAppId(next.length > 0 ? next[0].id : null);
            return next;
          });
        } else if (selectedApp) {
          void scanLeftoversForApp(selectedApp);
        }
      } else if (pendingDelete.kind === 'leftovers' && selectedApp) {
        void scanLeftoversForApp(selectedApp);
      } else if (pendingDelete.kind === 'startup') {
        void loadStartupItems();
      }
    } catch (err) {
      toast.error(`执行失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const handleToggleStartup = async (item: StartupItem) => {
    if (!item.canToggle || togglingStartupId) return;
    const nextEnabled = !item.enabled;
    setTogglingStartupId(item.id);
    try {
      const res = await window.tidyApi.toggleStartupItem(item, nextEnabled);
      if (res.ok) {
        toast.success(`${item.name} 已${res.enabled ? '启用' : '禁用'}`);
        await loadStartupItems();
      } else {
        toast.error(res.message || '切换启动项状态失败');
      }
    } catch (err) {
      toast.error(`切换失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTogglingStartupId(null);
    }
  };

  const handleRefresh = () => {
    if (subTab === 'apps') {
      void loadApps();
    } else {
      void loadStartupItems();
    }
  };

  const isBusy = subTab === 'apps' ? appsLoading : startupLoading;

  return (
    <div className="appmgr-page">
      {/* Flat top control bar */}
      <div className="appmgr-toolbar">
        <div className="pill-tabs" role="tablist" aria-label="应用管理视图">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'apps'}
            className={`pill-tab appmgr-seg-tab ${subTab === 'apps' ? 'active' : ''}`}
            onClick={() => setSubTab('apps')}
          >
            <AppWindow size={14} />
            <span>已安装应用</span>
            <span className="appmgr-count-chip tabular-nums">{apps.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'startup'}
            className={`pill-tab appmgr-seg-tab ${subTab === 'startup' ? 'active' : ''}`}
            onClick={() => setSubTab('startup')}
          >
            <Power size={14} />
            <span>开机自启项</span>
            <span className="appmgr-count-chip tabular-nums">{startupItems.length}</span>
          </button>
        </div>

        <div className="appmgr-toolbar-right">
          <div className="appmgr-search-wrap">
            <Search size={14} className="appmgr-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="input appmgr-search-input"
              placeholder={subTab === 'apps' ? '搜索应用名称或路径...' : '搜索自启项名称或标签...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="appmgr-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                <X size={13} />
              </button>
            )}
          </div>

          {subTab === 'apps' ? (
            <select
              className="select appmgr-sort-select"
              aria-label="排序方式"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as AppSortBy)}
            >
              <option value="size">按占用</option>
              <option value="name">按名称</option>
              <option value="modified">按更新</option>
            </select>
          ) : (
            <div className="pill-tabs" role="group" aria-label="作用域筛选">
              {(['all', 'user', 'system'] as StartupFilter[]).map((scopeKey) => (
                <button
                  key={scopeKey}
                  type="button"
                  className={`pill-tab ${startupFilter === scopeKey ? 'active' : ''}`}
                  onClick={() => setStartupFilter(scopeKey)}
                >
                  {scopeKey === 'all' ? '全部' : scopeKey === 'user' ? '用户级' : '系统级'}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={handleRefresh}
            disabled={isBusy}
          >
            <RefreshCw size={14} className={isBusy ? 'spin' : undefined} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Installed Apps 2-pane split */}
      {subTab === 'apps' && (
        <div className="appmgr-split">
          {/* Left pane: Apps list */}
          <section className="appmgr-pane appmgr-list-pane" aria-label="已安装应用列表">
            <div className="appmgr-pane-head">
              <span className="appmgr-pane-meta">
                共 <strong>{filteredApps.length}</strong> 款应用
              </span>
              <span className="appmgr-pane-meta tabular-nums">
                合计 <strong>{formatBytes(totalAppBytes)}</strong>
              </span>
            </div>

            <div className="appmgr-list-scroll">
              {appsLoading && apps.length === 0 ? (
                <div className="appmgr-empty-box">
                  <RefreshCw size={18} className="spin muted" />
                  <span>正在扫描已安装应用...</span>
                </div>
              ) : filteredApps.length === 0 ? (
                <div className="appmgr-empty-box">
                  <AppWindow size={20} className="muted" />
                  <span>{searchQuery ? '未找到匹配应用' : '暂无可显示应用'}</span>
                </div>
              ) : (
                filteredApps.map((app) => {
                  const isActive = app.id === selectedAppId;
                  return (
                    <button
                      key={app.id}
                      type="button"
                      className={`appmgr-app-row ${isActive ? 'active' : ''}`}
                      onClick={() => setSelectedAppId(app.id)}
                    >
                      <div className="appmgr-app-icon">
                        {app.iconDataUrl ? (
                          <img src={app.iconDataUrl} alt="" width={32} height={32} />
                        ) : (
                          <span className="appmgr-icon-fallback">{getAppInitials(app.name)}</span>
                        )}
                      </div>
                      <div className="appmgr-app-main">
                        <div className="appmgr-app-title-row">
                          <span className="appmgr-app-name truncate">{app.name}</span>
                          {app.version && (
                            <span className="appmgr-ver-tag mono truncate">v{app.version}</span>
                          )}
                          {app.isSystemProtected && (
                            <span className="badge badge-neutral" title="系统保护应用">
                              <Lock size={10} />
                              保护
                            </span>
                          )}
                        </div>
                        <div className="appmgr-app-sub mono truncate" title={app.appPath}>
                          {app.bundleId || app.appPath}
                        </div>
                      </div>
                      <div className="appmgr-app-metrics tabular-nums">
                        <span className="appmgr-app-size">{formatBytes(app.sizeBytes)}</span>
                        <span className="appmgr-app-date">{formatShortDate(app.modifiedAt)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Right pane: App detail & leftovers inspector */}
          <section className="appmgr-pane appmgr-detail-pane" aria-label="应用详情与关联残留">
            {!selectedApp ? (
              <div className="appmgr-empty-box">
                <AppWindow size={24} className="muted" />
                <span>选择左侧应用查看关联残留</span>
              </div>
            ) : (
              <>
                <div className="appmgr-detail-head">
                  <div className="appmgr-detail-identity">
                    <div className="appmgr-detail-icon">
                      {selectedApp.iconDataUrl ? (
                        <img src={selectedApp.iconDataUrl} alt="" width={44} height={44} />
                      ) : (
                        <span className="appmgr-icon-fallback lg">
                          {getAppInitials(selectedApp.name)}
                        </span>
                      )}
                    </div>
                    <div className="appmgr-detail-meta">
                      <div className="appmgr-detail-title-row">
                        <h2 className="appmgr-detail-name truncate">{selectedApp.name}</h2>
                        {selectedApp.version && (
                          <span className="badge badge-neutral mono">v{selectedApp.version}</span>
                        )}
                        {selectedApp.isSystemProtected && (
                          <span className="badge badge-moderate">
                            <Lock size={11} />
                            系统保护
                          </span>
                        )}
                      </div>
                      {selectedApp.bundleId && (
                        <div className="appmgr-detail-sub mono truncate">{selectedApp.bundleId}</div>
                      )}
                      <div
                        className="appmgr-detail-path mono truncate"
                        title={selectedApp.appPath}
                      >
                        {selectedApp.appPath || '--'}
                      </div>
                    </div>
                  </div>

                  <div className="appmgr-kpi-strip">
                    <div className="appmgr-kpi-cell">
                      <span className="appmgr-kpi-label">应用本体</span>
                      <span className="appmgr-kpi-val tabular-nums">
                        {formatBytes(selectedApp.sizeBytes)}
                      </span>
                    </div>
                    <div className="appmgr-kpi-cell">
                      <span className="appmgr-kpi-label">关联残留</span>
                      <span className="appmgr-kpi-val tabular-nums">
                        {leftoversLoading
                          ? '扫描中...'
                          : `${formatBytes(leftoverResult?.totalLeftoverBytes || 0)} (${leftovers.length} 项)`}
                      </span>
                    </div>
                  </div>

                  <div className="appmgr-detail-actions">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={
                        selectedApp.isSystemProtected || !selectedApp.appPath || deleting
                      }
                      title={
                        selectedApp.isSystemProtected
                          ? '受保护应用禁止直接卸载'
                          : '卸载应用本体及选中残留'
                      }
                      onClick={handleRequestFullUninstall}
                    >
                      <Trash2 size={14} />
                      <span>彻底卸载</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={selectedLeftoverPaths.size === 0 || deleting}
                      onClick={handleRequestCleanLeftovers}
                    >
                      <Sparkles size={14} />
                      <span>
                        仅清残留
                        {selectedLeftoverPaths.size > 0
                          ? ` (${formatBytes(selectedLeftoverBytes)})`
                          : ''}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={!selectedApp.appPath}
                      onClick={() => void window.tidyApi.showItemInFolder(selectedApp.appPath)}
                    >
                      <FolderOpen size={14} />
                      <span>定位文件</span>
                    </button>

                    {onOpenInTerminal && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={!selectedApp.appPath}
                        title="在内置终端中打开所在目录"
                        onClick={() => onOpenInTerminal(selectedApp.appPath)}
                      >
                        <Terminal size={14} />
                        <span>终端</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Leftovers section */}
                <div className="appmgr-leftover-bar">
                  <label className="appmgr-select-all">
                    <input
                      type="checkbox"
                      checked={allLeftoversSelected}
                      disabled={leftovers.length === 0}
                      onChange={toggleAllLeftovers}
                    />
                    <span>
                      关联残留 ({selectedLeftoverPaths.size}/{leftovers.length})
                    </span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-icon"
                    title="重新扫描残留"
                    aria-label="重新扫描残留"
                    disabled={leftoversLoading}
                    onClick={() => void scanLeftoversForApp(selectedApp)}
                  >
                    <RefreshCw size={13} className={leftoversLoading ? 'spin' : undefined} />
                  </button>
                </div>

                <div className="appmgr-leftover-scroll">
                  {leftoversLoading ? (
                    <div className="appmgr-empty-box">
                      <RefreshCw size={17} className="spin muted" />
                      <span>正在检索关联残留...</span>
                    </div>
                  ) : leftovers.length === 0 ? (
                    <div className="appmgr-empty-box">
                      <Sparkles size={18} className="muted" />
                      <span>未发现关联残留</span>
                    </div>
                  ) : (
                    leftovers.map((item: AppLeftoverItem) => {
                      const checked = selectedLeftoverPaths.has(item.path);
                      const catMeta = LEFTOVER_CATEGORY_META[item.category] || LEFTOVER_CATEGORY_META.other;
                      return (
                        <div
                          key={item.path}
                          className={`appmgr-leftover-row ${checked ? 'checked' : ''}`}
                        >
                          <label className="appmgr-leftover-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLeftoverSelection(item.path)}
                            />
                            <span className={catMeta.className}>{catMeta.label}</span>
                            <div className="appmgr-leftover-info">
                              <span className="appmgr-leftover-name truncate">{item.name}</span>
                              <span
                                className="appmgr-leftover-path mono truncate"
                                title={item.path}
                              >
                                {item.path}
                              </span>
                            </div>
                          </label>
                          <div className="appmgr-leftover-right">
                            <span className="appmgr-leftover-size tabular-nums">
                              {formatBytes(item.sizeBytes)}
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-icon"
                              title="在访达/资源管理器中定位"
                              aria-label={`定位 ${item.name}`}
                              onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                            >
                              <FolderOpen size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Sub-tab 2: Startup items */}
      {subTab === 'startup' && (
        <section className="appmgr-startup-wrap" aria-label="开机自启项管理">
          <div className="appmgr-pane-head appmgr-startup-head">
            <span className="appmgr-pane-meta">
              共 <strong>{filteredStartupItems.length}</strong> 项
            </span>
            <span className="appmgr-pane-meta tabular-nums">
              已启用 <strong>{enabledStartupCount}</strong> / {startupItems.length}
            </span>
          </div>

          {startupLoading && startupItems.length === 0 ? (
            <div className="appmgr-empty-box appmgr-startup-empty">
              <RefreshCw size={18} className="spin muted" />
              <span>正在扫描开机自启项...</span>
            </div>
          ) : filteredStartupItems.length === 0 ? (
            <div className="appmgr-empty-box appmgr-startup-empty">
              <Power size={20} className="muted" />
              <span>{searchQuery ? '未找到匹配自启项' : '暂无开机自启项'}</span>
            </div>
          ) : (
            <div className="table-wrap appmgr-startup-table-wrap">
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ width: '28%' }}>名称 / 标签</th>
                    <th style={{ width: '10%' }}>作用域</th>
                    <th style={{ width: '36%' }}>目标路径</th>
                    <th style={{ width: '10%' }}>状态</th>
                    <th style={{ width: '16%', textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStartupItems.map((item) => {
                    const isFileBacked = isFileBackedPath(item.sourcePath);
                    const isToggling = togglingStartupId === item.id;
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="appmgr-startup-name truncate" title={item.name}>
                            {item.name}
                          </div>
                          <div
                            className="appmgr-startup-label mono truncate"
                            title={item.label}
                          >
                            {item.label}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              item.scope === 'user' ? 'badge-info' : 'badge-neutral'
                            }`}
                          >
                            {item.scope === 'user' ? '用户' : '系统'}
                          </span>
                        </td>
                        <td>
                          <div
                            className="mono truncate appmgr-startup-path"
                            title={item.programPath || item.sourcePath}
                          >
                            {item.programPath || item.sourcePath}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${item.enabled ? 'badge-safe' : 'badge-neutral'}`}
                          >
                            {item.enabled ? '已启用' : '已禁用'}
                          </span>
                        </td>
                        <td>
                          <div className="appmgr-startup-actions">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={item.enabled}
                              aria-label={`${item.enabled ? '禁用' : '启用'} ${item.name}`}
                              className={`switch ${item.enabled ? 'on' : ''}`}
                              disabled={!item.canToggle || isToggling}
                              title={
                                item.canToggle
                                  ? item.enabled
                                    ? '点击禁用'
                                    : '点击启用'
                                  : '系统级项仅只读'
                              }
                              onClick={() => void handleToggleStartup(item)}
                            />
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-icon"
                              disabled={!isFileBacked}
                              title={isFileBacked ? '定位配置文件' : '注册表项'}
                              aria-label={`定位 ${item.name}`}
                              onClick={() => void window.tidyApi.showItemInFolder(item.sourcePath)}
                            >
                              <FolderOpen size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-icon appmgr-del-icon-btn"
                              disabled={!item.canDelete || !isFileBacked || deleting}
                              title={
                                item.canDelete && isFileBacked
                                  ? '移除启动项文件'
                                  : '系统级项禁止删除'
                              }
                              aria-label={`删除 ${item.name}`}
                              onClick={() => handleRequestDeleteStartup(item)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDeleteModal
        open={Boolean(pendingDelete)}
        mode={deleteMode}
        itemCount={pendingDelete?.paths.length || 0}
        totalBytes={pendingDelete?.totalBytes || 0}
        samplePaths={pendingDelete?.paths || []}
        busy={deleting}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
};
