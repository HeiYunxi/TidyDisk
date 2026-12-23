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
  FILE_CATEGORY_COLORS,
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
            borderRadius: 3,
            padding: '0 2px',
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
      {/* Main Search Box & Scope */}
      <div className="card stack-sm">
        <div className="row" style={{ gap: 10 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={17}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              ref={inputRef}
              className="input"
              style={{ paddingLeft: 38, paddingRight: 34, height: 42, fontSize: 14.5 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void executeSearch();
              }}
              placeholder="输入文件名关键词（支持多词空格组合如「合同 2026」或通配符 *.pdf）..."
            />
            {keyword && (
              <button
                className="btn btn-ghost btn-icon"
                style={{
                  position: 'absolute',
                  right: 6,
                  top: '50%',
                  transform: 'translateY(-50%)',
                }}
                onClick={() => {
                  setKeyword('');
                  inputRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <button
            className="btn btn-primary"
            style={{ height: 42 }}
            onClick={() => void executeSearch()}
            disabled={!rootPath || searching}
          >
            <RefreshCw size={15} className={searching ? 'spin' : ''} />
            {searching ? '查找中...' : '立即查找'}
          </button>
        </div>

        {/* Scope Shortcuts */}
        <div className="row-wrap" style={{ gap: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            查找范围：
          </span>
          {quickDirs
            .filter((d) => d.exists)
            .map((dir) => (
              <button
                key={dir.id}
                className={`btn btn-sm ${rootPath === dir.path ? 'btn-primary' : ''}`}
                onClick={() => setRootPath(dir.path)}
              >
                {dir.label}
              </button>
            ))}
          <button className="btn btn-sm" onClick={handleBrowse}>
            <FolderSearch size={13} />
            自定义目录
          </button>
          {rootPath && (
            <span className="mono muted truncate" style={{ maxWidth: 260, fontSize: 11.5 }}>
              当前：{rootPath}
            </span>
          )}
        </div>

        {/* Multi-dimensional Filters */}
        <div className="row-wrap" style={{ gap: 10, paddingTop: 4 }}>
          <select
            className="select"
            style={{ width: 170 }}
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
            style={{ width: 135 }}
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
            style={{ width: 135 }}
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
            style={{ width: 135 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SearchSortBy)}
          >
            <option value="relevance">按相关度排序</option>
            <option value="modified">按最新修改</option>
            <option value="size">按体积从大到小</option>
          </select>

          <label className="row" style={{ fontSize: 12.5, cursor: 'pointer', gap: 5 }}>
            <input
              type="checkbox"
              checked={includeHidden}
              onChange={(e) => setIncludeHidden(e.target.checked)}
            />
            <span>包含隐藏文件</span>
          </label>

          <label className="row" style={{ fontSize: 12.5, cursor: 'pointer', gap: 5 }}>
            <input
              type="checkbox"
              checked={includeNodeModules}
              onChange={(e) => setIncludeNodeModules(e.target.checked)}
            />
            <span>包含 node_modules</span>
          </label>
        </div>
      </div>

      {/* Results Area */}
      {!result && !searching && (
        <div className="card empty-state">
          <Search size={34} color="var(--accent)" />
          <div style={{ fontWeight: 650, fontSize: 16, color: 'var(--text-primary)' }}>
            极速查找本地文件与文件夹
          </div>
          <div style={{ maxWidth: 480, fontSize: 13 }}>
            支持 macOS Spotlight 毫秒级索引加速与 Windows/跨平台并行高速扫描。输入文件名关键词、通配符（如{' '}
            <span className="mono">*.pdf</span>）或直接选择类型/体积/时间条件即可瞬间定位。
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            小技巧：在应用任意页面按 <span className="badge badge-neutral">⌘K / Ctrl+K</span> 可一键直达搜索框
          </div>
        </div>
      )}

      {searching && !result && (
        <div className="card empty-state">
          <RefreshCw size={26} className="spin" color="var(--accent)" />
          <div>正在高速检索文件...</div>
        </div>
      )}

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
            }}
          >
            <div className="row" style={{ gap: 10 }}>
              <strong>找到 {result.items.length} 项</strong>
              {result.truncated && (
                <span className="badge badge-moderate">仅展示前 200 项，请缩小关键词范围</span>
              )}
              <span className="badge badge-info">
                <Zap size={11} />
                {result.engine === 'spotlight' ? 'Spotlight 极速索引' : '并行目录高速扫描'}
              </span>
            </div>
            <div className="row" style={{ gap: 10 }}>
              <div className="muted" style={{ fontSize: 12 }}>
                耗时 {formatDurationMs(result.durationMs)} · 检索{' '}
                {result.scannedCount.toLocaleString()} 项
              </div>
              <div className="pill-tabs">
                <button
                  className={`pill-tab ${displayMode === 'list' ? 'active' : ''}`}
                  title="列表视图（含缩略图）"
                  onClick={() => setDisplayMode('list')}
                >
                  <span className="row" style={{ gap: 4 }}>
                    <LayoutList size={13} /> 列表
                  </span>
                </button>
                <button
                  className={`pill-tab ${displayMode === 'grid' ? 'active' : ''}`}
                  title="网格画廊视图"
                  onClick={() => setDisplayMode('grid')}
                >
                  <span className="row" style={{ gap: 4 }}>
                    <LayoutGrid size={13} /> 网格
                  </span>
                </button>
              </div>
            </div>
          </div>

          {result.items.length === 0 ? (
            <div className="empty-state">
              <Search size={28} />
              <div>没有找到匹配的文件，试试减少关键词或切换查找范围</div>
            </div>
          ) : displayMode === 'list' ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th>文件 / 目录名称与位置</th>
                    <th style={{ width: 100, textAlign: 'right' }}>大小</th>
                    <th style={{ width: 145 }}>修改时间</th>
                    <th style={{ width: 178, textAlign: 'right' }}>快捷操作</th>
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
                            <div className="mono muted truncate">{item.parentDir}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>
                        {item.isDirectory ? (
                          <span className="muted">文件夹</span>
                        ) : (
                          formatBytes(item.size)
                        )}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        {formatDateTime(item.modifiedAt)}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                          {!item.isDirectory && (
                            <button
                              className="btn btn-ghost btn-icon"
                              title="快速预览"
                              onClick={() => openSearchPreview(item.path)}
                            >
                              <Eye size={14} color="var(--accent)" />
                            </button>
                          )}
                          <button
                            className="btn btn-ghost btn-icon"
                            title="直接打开"
                            onClick={() => void window.tidyApi.openPath(item.path)}
                          >
                            <ExternalLink size={14} />
                          </button>
                          <button
                            className="btn btn-ghost btn-icon"
                            title="在访达/资源管理器中定位"
                            onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                          >
                            <FolderOpen size={14} />
                          </button>
                          <button
                            className="btn btn-ghost btn-icon"
                            title="复制完整路径"
                            onClick={() => void handleCopyPath(item.path)}
                          >
                            {copiedPath === item.path ? (
                              <Check size={14} color="var(--success)" />
                            ) : (
                              <Copy size={14} />
                            )}
                          </button>
                          <button
                            className="btn btn-ghost btn-icon"
                            title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                            onClick={() => setPendingDelete(item)}
                          >
                            <Trash2 size={14} color="var(--danger)" />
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
                    <span className="media-card-size">{formatBytes(item.size)}</span>
                  )}
                  <div
                    className="media-card-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      className="media-card-action-btn"
                      title="在访达/资源管理器中定位"
                      onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                    >
                      <FolderOpen size={13} />
                    </button>
                    <button
                      className="media-card-action-btn danger"
                      title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                      onClick={() => setPendingDelete(item)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="media-card-body">
                    <div className="media-card-name" title={item.path}>
                      {highlightName(item.name)}
                    </div>
                    <div className="media-card-meta">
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
