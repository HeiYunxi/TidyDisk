import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  FolderOpen,
  FolderSearch,
  LayoutGrid,
  LayoutList,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  DeleteMode,
  FileSearchItem,
  FileSearchResult,
  QuickDirectory,
  SearchCategoryFilter,
  SearchSortBy,
} from '../types/electron';
import {
  formatBytes,
  formatDateTime,
  formatDurationMs,
} from '../utils/format';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';
import { useToast } from './ToastProvider';

interface SearchViewProps {
  quickDirs: QuickDirectory[];
  deleteMode: DeleteMode;
  onCleaned: () => void;
  onOpenInTerminal?: (cwd?: string, command?: string, runImmediately?: boolean) => void;
}

const CATEGORY_OPTIONS: Array<{ value: SearchCategoryFilter; label: string }> = [
  { value: 'all', label: '全部类型' },
  { value: 'documents', label: '文档 (PDF/Office/TXT)' },
  { value: 'images', label: '图片' },
  { value: 'videos', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'archives', label: '压缩包' },
  { value: 'installers', label: '安装包/镜像' },
  { value: 'code', label: '代码与配置' },
  { value: 'design', label: '设计素材' },
  { value: 'folder', label: '仅文件夹' },
];

export const SearchView: React.FC<SearchViewProps> = ({
  quickDirs,
  deleteMode,
  onCleaned,
  onOpenInTerminal,
}) => {
  const toast = useToast();
  const defaultRoot =
    quickDirs.find((d) => d.id === 'home' && d.exists)?.path ||
    quickDirs.find((d) => d.exists)?.path ||
    '';

  const [rootPath, setRootPath] = useState(defaultRoot);
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState<SearchCategoryFilter>('all');
  const [minSizeBytes, setMinSizeBytes] = useState(0);
  const [modifiedWithinDays, setModifiedWithinDays] = useState(0);
  const [sortBy, setSortBy] = useState<SearchSortBy>('relevance');
  const [includeHidden, setIncludeHidden] = useState(false);
  const [includeNodeModules, setIncludeNodeModules] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useState(true);

  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<FileSearchResult | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FileSearchItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(-1);
  const [displayMode, setDisplayMode] = useState<'list' | 'grid'>('list');

  const previewablePaths = (result?.items || [])
    .filter((i) => !i.isDirectory)
    .map((i) => i.path);

  const openSearchPreview = (targetPath: string) => {
    const idx = previewablePaths.indexOf(targetPath);
    if (idx >= 0) setPreviewIndex(idx);
  };

  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!rootPath && defaultRoot) {
      setRootPath(defaultRoot);
    }
  }, [defaultRoot, rootPath]);

  const executeSearch = useCallback(
    async (overrideRoot?: string) => {
      const targetRoot = overrideRoot ?? rootPath;
      if (!targetRoot) return;
      const hasCriteria =
        keyword.trim().length > 0 ||
        category !== 'all' ||
        minSizeBytes > 0 ||
        modifiedWithinDays > 0;

      if (!hasCriteria) {
        setResult(null);
        return;
      }

      const seq = ++reqSeqRef.current;
      setSearching(true);
      try {
        const res = await window.tidyApi.searchFiles({
          rootPath: targetRoot,
          keyword,
          category,
          minSizeBytes,
          modifiedWithinDays,
          sortBy,
          includeHidden,
          includeNodeModules,
          maxResults: 200,
        });
        if (seq === reqSeqRef.current) {
          setResult(res);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [
      rootPath,
      keyword,
      category,
      minSizeBytes,
      modifiedWithinDays,
      sortBy,
      includeHidden,
      includeNodeModules,
    ]
  );

  // Instant debounced live search as user types or adjusts filters
  useEffect(() => {
    const timer = setTimeout(() => {
      void executeSearch();
    }, 260);
    return () => clearTimeout(timer);
  }, [executeSearch]);

  const handleBrowse = async () => {
    const picked = await window.tidyApi.selectFolder(rootPath || undefined);
    if (picked) {
      setRootPath(picked);
    }
  };

  const handleCopyPath = async (targetPath: string) => {
    try {
      await navigator.clipboard.writeText(targetPath);
      setCopiedPath(targetPath);
      toast.success('已复制文件路径到剪贴板');
      setTimeout(() => setCopiedPath((prev) => (prev === targetPath ? null : prev)), 1800);
    } catch {
      toast.error('复制文件路径失败');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const execRes = await window.tidyApi.executeCleanup([pendingDelete.path], deleteMode);
      setPendingDelete(null);
      if (execRes.deletedCount > 0) {
        toast.success(
          `已清理「${pendingDelete.name}」，释放 ${formatBytes(execRes.freedBytes)}`
        );
      } else if (execRes.failed.length > 0) {
        toast.warning(execRes.failed[0]?.error || '清理失败');
      }
      onCleaned();
      await executeSearch();
    } finally {
      setDeleting(false);
    }
  };

  const activeFilterCount =
    (category !== 'all' ? 1 : 0) +
    (minSizeBytes > 0 ? 1 : 0) +
    (modifiedWithinDays > 0 ? 1 : 0) +
    (includeHidden ? 1 : 0) +
    (includeNodeModules ? 1 : 0);

  const resetFilters = () => {
    setCategory('all');
    setMinSizeBytes(0);
    setModifiedWithinDays(0);
    setIncludeHidden(false);
    setIncludeNodeModules(false);
  };

  const highlightName = (name: string) => {
    const tokens = keyword
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/\*/g, ''))
      .filter((t) => t.length > 0);
    if (tokens.length === 0) return name;

    const escaped = tokens.map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const regex = new RegExp(`(${escaped})`, 'ig');
    const parts = name.split(regex);
    return parts.map((part, i) =>
      i % 2 === 1 ? (
        <mark
          key={i}
          style={{
            background: 'var(--accent-soft)',
            color: 'var(--accent)',
            borderRadius: 4,
            padding: '0 3px',
            fontWeight: 700,
          }}
        >
          {part}
        </mark>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      )
    );
  };

  return (
    <div className="stack-md">
      {/* Spotlight-Inspired Hero Search Card */}
      <div className="card stack-sm" style={{ padding: '18px 20px', gap: 12 }}>
        <div className="row" style={{ gap: 10 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={18}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 14,
                top: '50%',
                transform: 'translateY(-50%)',
                color: keyword ? 'var(--accent)' : 'var(--text-muted)',
                transition: 'color 0.15s ease',
              }}
            />
            <input
              ref={inputRef}
              className="input"
              style={{
                paddingLeft: 42,
                paddingRight: keyword ? 40 : 68,
                height: 46,
                fontSize: 15,
                borderRadius: 12,
                fontWeight: 500,
              }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void executeSearch();
              }}
              placeholder="搜索文件名或通配符，如 *.pdf"
            />
            {keyword ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="清空搜索关键词"
                title="清空搜索"
                style={{
                  position: 'absolute',
                  right: 7,
                  top: '50%',
                  transform: 'translateY(-50%)',
                }}
                onClick={() => {
                  setKeyword('');
                  inputRef.current?.focus();
                }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            ) : (
              <span
                className="mono muted"
                style={{
                  position: 'absolute',
                  right: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontSize: 11,
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  pointerEvents: 'none',
                }}
              >
                ⌘K
              </span>
            )}
          </div>

          <button
            type="button"
            className={`btn ${filtersExpanded ? '' : 'btn-ghost'}`}
            style={{ height: 46, borderRadius: 12 }}
            onClick={() => setFiltersExpanded((v) => !v)}
            title="展开或收起多维筛选条件"
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            筛选
            {activeFilterCount > 0 && (
              <span
                className="badge badge-info"
                style={{ padding: '1px 6px', fontVariantNumeric: 'tabular-nums' }}
              >
                {activeFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 46, borderRadius: 12, padding: '0 18px' }}
            onClick={() => void executeSearch()}
            disabled={!rootPath || searching}
          >
            <RefreshCw size={15} className={searching ? 'spin' : ''} aria-hidden="true" />
            {searching ? '查找中...' : '立即查找'}
          </button>
        </div>

        {/* Scope Shortcuts */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
              查找范围
            </span>
            {quickDirs
              .filter((d) => d.exists)
              .map((dir) => (
                <button
                  key={dir.id}
                  type="button"
                  className={`btn btn-sm ${rootPath === dir.path ? 'btn-primary' : ''}`}
                  onClick={() => setRootPath(dir.path)}
                >
                  {dir.label}
                </button>
              ))}
            <button type="button" className="btn btn-sm" onClick={handleBrowse}>
              <FolderSearch size={13} aria-hidden="true" />
              自定义目录
            </button>
          </div>
          {rootPath && (
            <span
              className="mono muted truncate"
              style={{ maxWidth: 280, fontSize: 11.5 }}
              title={rootPath}
            >
              {rootPath}
            </span>
          )}
        </div>

        {/* Expandable Multi-Dimensional Filter Tray */}
        {filtersExpanded && (
          <div
            className="row-between"
            style={{
              flexWrap: 'wrap',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="row-wrap" style={{ gap: 8 }}>
              <select
                className="select"
                aria-label="按文件类型筛选"
                style={{ width: 168, height: 32, padding: '4px 8px', background: 'var(--bg-card)' }}
                value={category}
                onChange={(e) => setCategory(e.target.value as SearchCategoryFilter)}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                className="select"
                aria-label="按最小体积筛选"
                style={{ width: 126, height: 32, padding: '4px 8px', background: 'var(--bg-card)' }}
                value={minSizeBytes}
                onChange={(e) => setMinSizeBytes(Number(e.target.value))}
              >
                <option value={0}>体积不限</option>
                <option value={1024 * 1024}>大于 1 MB</option>
                <option value={10 * 1024 * 1024}>大于 10 MB</option>
                <option value={100 * 1024 * 1024}>大于 100 MB</option>
                <option value={500 * 1024 * 1024}>大于 500 MB</option>
              </select>

              <select
                className="select"
                aria-label="按修改时间筛选"
                style={{ width: 132, height: 32, padding: '4px 8px', background: 'var(--bg-card)' }}
                value={modifiedWithinDays}
                onChange={(e) => setModifiedWithinDays(Number(e.target.value))}
              >
                <option value={0}>修改时间不限</option>
                <option value={1}>今天 (24h 内)</option>
                <option value={7}>最近 7 天</option>
                <option value={30}>最近 30 天</option>
                <option value={365}>最近 1 年</option>
              </select>

              <select
                className="select"
                aria-label="排序方式"
                style={{ width: 134, height: 32, padding: '4px 8px', background: 'var(--bg-card)' }}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SearchSortBy)}
              >
                <option value="relevance">按相关度排序</option>
                <option value="modified">按最新修改</option>
                <option value="size">按体积从大到小</option>
              </select>

              <label
                className="row"
                style={{
                  fontSize: 12,
                  cursor: 'pointer',
                  gap: 5,
                  padding: '0 6px',
                  color: 'var(--text-secondary)',
                }}
              >
                <input
                  type="checkbox"
                  checked={includeHidden}
                  onChange={(e) => setIncludeHidden(e.target.checked)}
                />
                <span>含隐藏文件</span>
              </label>

              <label
                className="row"
                style={{
                  fontSize: 12,
                  cursor: 'pointer',
                  gap: 5,
                  padding: '0 6px',
                  color: 'var(--text-secondary)',
                }}
              >
                <input
                  type="checkbox"
                  checked={includeNodeModules}
                  onChange={(e) => setIncludeNodeModules(e.target.checked)}
                />
                <span>含 node_modules</span>
              </label>
            </div>

            {activeFilterCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={resetFilters}
              >
                重置筛选
              </button>
            )}
          </div>
        )}
      </div>

      {/* Empty Initial State */}
      {!result && !searching && (
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <div
            aria-hidden="true"
            style={{
              width: 56,
              height: 56,
              borderRadius: 14,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 4,
            }}
          >
            <Search size={26} />
          </div>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text-primary)' }}>
            快速查找本地文件
          </div>
          <div className="row-wrap" style={{ justifyContent: 'center', marginTop: 8, gap: 6 }}>
            {['*.pdf', '*.dmg', '截图', '2026'].map((sample) => (
              <button
                key={sample}
                type="button"
                className="btn btn-sm mono"
                onClick={() => setKeyword(sample)}
              >
                {sample}
              </button>
            ))}
          </div>
        </div>
      )}

      {searching && !result && (
        <div className="card empty-state" style={{ padding: '52px 24px' }}>
          <RefreshCw size={26} className="spin" color="var(--accent)" aria-hidden="true" />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            正在搜索...
          </div>
        </div>
      )}

      {/* Results Area */}
      {result && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div
            className="row-between"
            style={{
              padding: '12px 16px',
              background: 'var(--bg-subtle)',
              borderBottom: '1px solid var(--border)',
              flexWrap: 'wrap',
              gap: 8,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <div className="row-wrap" style={{ gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>找到 {result.items.length} 项</strong>
              {result.truncated && (
                <span className="badge badge-moderate">仅显示前 200 项</span>
              )}
              <span className="badge badge-info">
                <Zap size={11} aria-hidden="true" />
                {result.engine === 'spotlight' ? 'Spotlight' : '并行扫描'}
              </span>
            </div>
            <div className="row" style={{ gap: 10 }}>
              <div className="muted" style={{ fontSize: 12 }}>
                耗时 {formatDurationMs(result.durationMs)} · 检索{' '}
                {result.scannedCount.toLocaleString()} 项
              </div>
              <div className="pill-tabs">
                <button
                  type="button"
                  className={`pill-tab ${displayMode === 'list' ? 'active' : ''}`}
                  title="列表视图"
                  onClick={() => setDisplayMode('list')}
                >
                  <span className="row" style={{ gap: 4 }}>
                    <LayoutList size={13} aria-hidden="true" /> 列表
                  </span>
                </button>
                <button
                  type="button"
                  className={`pill-tab ${displayMode === 'grid' ? 'active' : ''}`}
                  title="网格视图"
                  onClick={() => setDisplayMode('grid')}
                >
                  <span className="row" style={{ gap: 4 }}>
                    <LayoutGrid size={13} aria-hidden="true" /> 网格
                  </span>
                </button>
              </div>
            </div>
          </div>

          {result.items.length === 0 ? (
            <div className="empty-state" style={{ padding: '48px 24px' }}>
              <Search size={28} aria-hidden="true" />
              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                未找到匹配文件
              </div>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginTop: 6 }}
                  onClick={resetFilters}
                >
                  重置筛选
                </button>
              )}
            </div>
          ) : displayMode === 'list' ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th>文件 / 目录名称与位置</th>
                    <th style={{ width: 102, textAlign: 'right' }}>大小</th>
                    <th style={{ width: 148 }}>修改时间</th>
                    <th style={{ width: 212, textAlign: 'right' }}>快捷操作</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((item) => (
                    <tr key={item.path}>
                      <td style={{ maxWidth: 460 }}>
                        <div className="row" style={{ gap: 10 }}>
                          <div
                            style={{ cursor: 'pointer' }}
                            onClick={() => {
                              if (item.isDirectory) {
                                void window.tidyApi.openPath(item.path);
                              } else {
                                openSearchPreview(item.path);
                              }
                            }}
                          >
                            <FileThumbnail
                              path={item.path}
                              name={item.name}
                              isDirectory={item.isDirectory}
                              category={item.category}
                              extension={item.extension}
                              variant="list"
                            />
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div
                              className="truncate"
                              style={{ fontWeight: 600, cursor: 'pointer' }}
                              title={item.isDirectory ? item.path : `点击预览：${item.path}`}
                              onClick={() => {
                                if (item.isDirectory) {
                                  void window.tidyApi.openPath(item.path);
                                } else {
                                  openSearchPreview(item.path);
                                }
                              }}
                            >
                              {highlightName(item.name)}
                            </div>
                            <div className="mono muted truncate" title={item.parentDir}>
                              {item.parentDir}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          fontWeight: 650,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {item.isDirectory ? (
                          <span className="muted" style={{ fontWeight: 400 }}>
                            文件夹
                          </span>
                        ) : (
                          formatBytes(item.size)
                        )}
                      </td>
                      <td
                        className="muted"
                        style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatDateTime(item.modifiedAt)}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                          {!item.isDirectory && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`预览 ${item.name}`}
                              title="快速预览"
                              onClick={() => openSearchPreview(item.path)}
                            >
                              <Eye size={14} color="var(--accent)" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`打开 ${item.name}`}
                            title="直接打开"
                            onClick={() => void window.tidyApi.openPath(item.path)}
                          >
                            <ExternalLink size={14} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`定位 ${item.name}`}
                            title="在访达/资源管理器中定位"
                            onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                          >
                            <FolderOpen size={14} aria-hidden="true" />
                          </button>
                          {onOpenInTerminal && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`在终端中打开 ${item.name} 所在目录`}
                              title="在终端中打开所在目录"
                              onClick={() =>
                                onOpenInTerminal(item.isDirectory ? item.path : item.parentDir)
                              }
                            >
                              <Terminal size={14} aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`复制路径 ${item.name}`}
                            title="复制完整路径"
                            onClick={() => void handleCopyPath(item.path)}
                          >
                            {copiedPath === item.path ? (
                              <Check size={14} color="var(--success)" aria-hidden="true" />
                            ) : (
                              <Copy size={14} aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`清理 ${item.name}`}
                            title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                            onClick={() => setPendingDelete(item)}
                          >
                            <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="media-grid">
              {result.items.map((item) => (
                <div
                  key={item.path}
                  className="media-card"
                  onClick={() => {
                    if (item.isDirectory) void window.tidyApi.openPath(item.path);
                    else openSearchPreview(item.path);
                  }}
                >
                  <FileThumbnail
                    path={item.path}
                    name={item.name}
                    isDirectory={item.isDirectory}
                    category={item.category}
                    extension={item.extension}
                    variant="grid"
                  />
                  {!item.isDirectory && (
                    <span
                      className="media-card-size"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {formatBytes(item.size)}
                    </span>
                  )}
                  <div
                    className="media-card-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="media-card-action-btn"
                      aria-label={`定位 ${item.name}`}
                      title="在访达/资源管理器中定位"
                      onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                    >
                      <FolderOpen size={13} aria-hidden="true" />
                    </button>
                    {onOpenInTerminal && (
                      <button
                        type="button"
                        className="media-card-action-btn"
                        aria-label={`在终端中打开 ${item.name} 所在目录`}
                        title="在终端中打开所在目录"
                        onClick={() =>
                          onOpenInTerminal(item.isDirectory ? item.path : item.parentDir)
                        }
                      >
                        <Terminal size={13} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="media-card-action-btn danger"
                      aria-label={`清理 ${item.name}`}
                      title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                      onClick={() => setPendingDelete(item)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="media-card-body">
                    <div className="media-card-name" title={item.path}>
                      {highlightName(item.name)}
                    </div>
                    <div
                      className="media-card-meta"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      <span className="truncate">{item.parentDir.split(/[\\/]/).pop()}</span>
                      <span>{formatDateTime(item.modifiedAt).slice(0, 10)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <FilePreviewModal
        paths={previewablePaths}
        currentIndex={previewIndex}
        deleteMode={deleteMode}
        onChangeIndex={setPreviewIndex}
        onClose={() => setPreviewIndex(-1)}
        onRequestDelete={(filePath, size) => {
          const found = result?.items.find((i) => i.path === filePath);
          if (found) setPendingDelete(found);
          else {
            setPendingDelete({
              name: filePath.split(/[\\/]/).pop() || filePath,
              path: filePath,
              parentDir: '',
              size,
              isDirectory: false,
              extension: '',
              category: 'other',
              modifiedAt: Date.now(),
              score: 0,
            });
          }
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(pendingDelete)}
        mode={deleteMode}
        itemCount={pendingDelete ? 1 : 0}
        totalBytes={pendingDelete?.size || 0}
        samplePaths={pendingDelete ? [pendingDelete.path] : []}
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
