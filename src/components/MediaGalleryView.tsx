import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LayoutList,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DeleteMode,
  MediaItem,
  MediaScanResult,
  MediaScope,
  MediaSortBy,
  MediaTypeFilter,
} from '../types/electron';
import { formatBytes, formatDateTime, formatDurationMs } from '../utils/format';
import { useFolderDrop } from '../hooks/useFolderDrop';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';
import { FolderDropOverlay } from './FolderDropOverlay';
import { useToast } from './ToastProvider';

interface MediaGalleryViewProps {
  deleteMode: DeleteMode;
  onCleaned: () => void;
}

const SCOPE_OPTIONS: Array<{ id: MediaScope; label: string; tip: string }> = [
  {
    id: 'common-all',
    label: '全部常用目录',
    tip: '扫描图片、影片、下载、桌面、文稿及系统照片图库原图（自动排除缓存副本）',
  },
  {
    id: 'common-no-photos',
    label: '散落目录（不含相册）',
    tip: '扫描下载、桌面、文稿、图片、影片中的散落文件，跳过 Photos Library',
  },
  {
    id: 'home',
    label: '全用户目录 (~)',
    tip: '递归扫描整个用户主目录（跳过系统 Library/AppData、node_modules 与隐藏目录）',
  },
  {
    id: 'custom',
    label: '自定义目录',
    tip: '选择任意本地文件夹或外接硬盘平铺扫描其中全部图片与视频',
  },
];

function formatYearMonthTitle(ym: string): string {
  const [y, m] = ym.split('-');
  if (!y || !m) return ym;
  return `${y} 年 ${Number(m)} 月`;
}

export const MediaGalleryView: React.FC<MediaGalleryViewProps> = ({
  deleteMode,
  onCleaned,
}) => {
  const toast = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<MediaScope>('common-all');
  const [customDir, setCustomDir] = useState('');
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<MediaScanResult | null>(null);

  // Client-side instant filters & layout controls
  const [mediaType, setMediaType] = useState<MediaTypeFilter>('all');
  const [sortBy, setSortBy] = useState<MediaSortBy>('newest');
  const [minSizeBytes, setMinSizeBytes] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [groupByMonth, setGroupByMonth] = useState(true);
  const [displayMode, setDisplayMode] = useState<'grid' | 'list'>('grid');
  const [visibleLimit, setVisibleLimit] = useState(120);

  // Selection (for batch cleanup) & active inspected item (bottom details bar)
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [inspectedItem, setInspectedItem] = useState<MediaItem | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Lightbox & Delete Modal
  const [previewIndex, setPreviewIndex] = useState(-1);
  const [pendingDeletePaths, setPendingDeletePaths] = useState<
    Array<{ path: string; size: number }>
  >([]);
  const [deleting, setDeleting] = useState(false);

  const runScan = useCallback(
    async (nextScope: MediaScope, nextCustomDir?: string) => {
      if (nextScope === 'custom' && !(nextCustomDir || customDir)) return;
      setScanning(true);
      try {
        const res = await window.tidyApi.scanMedia({
          scope: nextScope,
          customDir: nextScope === 'custom' ? nextCustomDir || customDir : undefined,
        });
        setResult(res);
        setCheckedPaths(new Set());
        setInspectedItem(null);
        setVisibleLimit(120);
      } finally {
        setScanning(false);
      }
    },
    [customDir]
  );

  // Auto-scan on first mount with default scope
  useEffect(() => {
    void runScan('common-all');
  }, []);

  const handleSelectScope = async (nextScope: MediaScope) => {
    if (nextScope === 'custom') {
      const picked = await window.tidyApi.selectFolder(customDir || undefined);
      if (!picked) return;
      setCustomDir(picked);
      setScope('custom');
      await runScan('custom', picked);
      return;
    }
    setScope(nextScope);
    await runScan(nextScope);
  };

  const filteredItems = useMemo(() => {
    if (!result) return [];
    const q = keyword.trim().toLowerCase();
    const list = result.items.filter((item) => {
      if (mediaType !== 'all' && item.mediaType !== mediaType) return false;
      if (minSizeBytes > 0 && item.size < minSizeBytes) return false;
      if (q) {
        const hay = `${item.name} ${item.parentDir} ${item.extension}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'newest') sorted.sort((a, b) => b.modifiedAt - a.modifiedAt);
    else if (sortBy === 'oldest') sorted.sort((a, b) => a.modifiedAt - b.modifiedAt);
    else if (sortBy === 'largest') sorted.sort((a, b) => b.size - a.size);
    else if (sortBy === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortBy === 'ext')
      sorted.sort((a, b) => a.extension.localeCompare(b.extension) || b.size - a.size);

    return sorted;
  }, [result, mediaType, minSizeBytes, keyword, sortBy]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit]
  );

  const groupedByMonth = useMemo(() => {
    if (!groupByMonth) return null;
    const map = new Map<string, MediaItem[]>();
    for (const item of visibleItems) {
      const list = map.get(item.yearMonth) || [];
      list.push(item);
      map.set(item.yearMonth, list);
    }
    return Array.from(map.entries());
  }, [visibleItems, groupByMonth]);

  const previewPaths = useMemo(() => filteredItems.map((i) => i.path), [filteredItems]);

  const openLightbox = useCallback(
    (item: MediaItem) => {
      setInspectedItem(item);
      const idx = previewPaths.indexOf(item.path);
      if (idx >= 0) setPreviewIndex(idx);
    },
    [previewPaths]
  );

  // QuickLook style Spacebar preview for the currently inspected media item
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!inspectedItem || previewIndex >= 0 || pendingDeletePaths.length > 0) return;
      if (!containerRef.current || containerRef.current.offsetParent === null) return;

      const target =
        (e.target as HTMLElement | null) || (document.activeElement as HTMLElement | null);
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'BUTTON' ||
          tag === 'A' ||
          target.isContentEditable
        ) {
          return;
        }
      }

      e.preventDefault();
      openLightbox(inspectedItem);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inspectedItem, previewIndex, pendingDeletePaths.length, openLightbox]);

  const { isDragging, dropProps } = useFolderDrop({
    disabled: scanning,
    onDropFolder: (dir) => {
      setCustomDir(dir);
      setScope('custom');
      toast.info(`已载入画廊扫描目录：${dir}`);
      void runScan('custom', dir);
    },
  });

  const toggleCheck = (filePath: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const checkedSummary = useMemo(() => {
    if (checkedPaths.size === 0 || !result)
      return { items: [] as Array<{ path: string; size: number }>, bytes: 0 };
    const items: Array<{ path: string; size: number }> = [];
    let bytes = 0;
    for (const item of result.items) {
      if (checkedPaths.has(item.path)) {
        items.push({ path: item.path, size: item.size });
        bytes += item.size;
      }
    }
    return { items, bytes };
  }, [checkedPaths, result]);

  const handleCopyPath = async (targetPath: string) => {
    try {
      await navigator.clipboard.writeText(targetPath);
      setCopiedPath(targetPath);
      toast.success('已复制文件路径到剪贴板');
      setTimeout(() => setCopiedPath((prev) => (prev === targetPath ? null : prev)), 1800);
    } catch {
      toast.error('复制路径失败');
    }
  };

  const handleConfirmDelete = async () => {
    if (pendingDeletePaths.length === 0) return;
    setDeleting(true);
    try {
      const execRes = await window.tidyApi.executeCleanup(
        pendingDeletePaths.map((p) => p.path),
        deleteMode
      );
      if (execRes.deletedCount > 0) {
        toast.success(
          `已清理 ${execRes.deletedCount} 个媒体文件，释放 ${formatBytes(execRes.freedBytes)}`
        );
      } else if (execRes.failed.length > 0) {
        toast.warning(execRes.failed[0]?.error || '清理失败');
      }
      const removedSet = new Set(pendingDeletePaths.map((p) => p.path));
      setResult((prev) => {
        if (!prev) return prev;
        const remaining = prev.items.filter((i) => !removedSet.has(i.path));
        let imgC = 0,
          imgB = 0,
          vidC = 0,
          vidB = 0;
        for (const it of remaining) {
          if (it.mediaType === 'image') {
            imgC += 1;
            imgB += it.size;
          } else {
            vidC += 1;
            vidB += it.size;
          }
        }
        return {
          ...prev,
          items: remaining,
          imageCount: imgC,
          imageBytes: imgB,
          videoCount: vidC,
          videoBytes: vidB,
        };
      });
      setCheckedPaths((prev) => {
        const next = new Set(prev);
        for (const p of removedSet) next.delete(p);
        return next;
      });
      if (inspectedItem && removedSet.has(inspectedItem.path)) {
        setInspectedItem(null);
      }
      setPendingDeletePaths([]);
      onCleaned();
    } finally {
      setDeleting(false);
    }
  };

  const hasActiveFilters = mediaType !== 'all' || minSizeBytes > 0 || keyword.trim().length > 0;
  const totalCount = result ? result.imageCount + result.videoCount : 0;
  const totalBytes = result ? result.imageBytes + result.videoBytes : 0;

  const renderGridItems = (items: MediaItem[]) => (
    <div className="media-grid">
      {items.map((item) => {
        const isChecked = checkedPaths.has(item.path);
        const isInspected = inspectedItem?.path === item.path;
        return (
          <div
            key={item.path}
            className={`media-card ${isChecked || isInspected ? 'selected' : ''}`}
            onClick={() => setInspectedItem(item)}
            onDoubleClick={() => openLightbox(item)}
            style={{
              boxShadow: isInspected
                ? '0 0 0 2px var(--accent), var(--shadow-md)'
                : undefined,
            }}
          >
            <FileThumbnail
              path={item.path}
              name={item.name}
              isDirectory={false}
              category={item.mediaType === 'image' ? 'images' : 'videos'}
              extension={item.extension}
              variant="grid"
            />
            <span
              className="media-card-size"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatBytes(item.size)}
            </span>

            {/* Top-left multi-select checkbox */}
            <button
              type="button"
              className={`media-card-check ${isChecked ? 'checked' : ''}`}
              aria-label={isChecked ? `取消勾选 ${item.name}` : `勾选 ${item.name}`}
              aria-pressed={isChecked}
              onClick={(e) => {
                e.stopPropagation();
                toggleCheck(item.path);
              }}
              title={isChecked ? '取消勾选' : '勾选以便批量清理'}
            >
              {isChecked ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
            </button>

            <div
              className="media-card-actions"
              style={{ left: 38 }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="media-card-action-btn"
                aria-label={`预览 ${item.name}`}
                title="全屏预览 (Space)"
                onClick={() => openLightbox(item)}
              >
                <Eye size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="media-card-action-btn"
                aria-label={`定位 ${item.name}`}
                title="在访达/资源管理器中查看位置"
                onClick={() => void window.tidyApi.showItemInFolder(item.path)}
              >
                <FolderOpen size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="media-card-action-btn danger"
                aria-label={`清理 ${item.name}`}
                title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                onClick={() => setPendingDeletePaths([{ path: item.path, size: item.size }])}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </div>

            <div className="media-card-body">
              <div className="media-card-name" title={item.path}>
                {item.name}
              </div>
              <div
                className="media-card-meta"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                <span
                  className="truncate"
                  style={{
                    padding: '1px 6px',
                    borderRadius: 5,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-secondary)',
                    fontSize: 10.5,
                    fontWeight: 550,
                  }}
                >
                  {item.sourceLabel}
                </span>
                <span style={{ flexShrink: 0 }}>{formatDateTime(item.modifiedAt).slice(0, 10)}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderListItems = (items: MediaItem[]) => (
    <div style={{ overflowX: 'auto' }}>
      <table className="list-table">
        <thead>
          <tr>
            <th style={{ width: 36 }} />
            <th>图片 / 视频名称与路径</th>
            <th style={{ width: 112 }}>来源区域</th>
            <th style={{ width: 98, textAlign: 'right' }}>体积</th>
            <th style={{ width: 146 }}>修改时间</th>
            <th style={{ width: 120, textAlign: 'right' }}>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const isChecked = checkedPaths.has(item.path);
            const isInspected = inspectedItem?.path === item.path;
            return (
              <tr
                key={item.path}
                style={{
                  background: isInspected ? 'var(--bg-active)' : undefined,
                }}
                onClick={() => setInspectedItem(item)}
                onDoubleClick={() => openLightbox(item)}
              >
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    aria-label={`选择 ${item.name}`}
                    onChange={() => toggleCheck(item.path)}
                  />
                </td>
                <td style={{ maxWidth: 420, cursor: 'pointer' }}>
                  <div className="row" style={{ gap: 10 }}>
                    <FileThumbnail
                      path={item.path}
                      name={item.name}
                      isDirectory={false}
                      category={item.mediaType === 'image' ? 'images' : 'videos'}
                      extension={item.extension}
                      variant="list"
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 600 }}>
                        {item.name}
                      </div>
                      <div className="mono muted truncate">{item.parentDir}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <span className="badge badge-neutral">{item.sourceLabel}</span>
                </td>
                <td
                  style={{
                    textAlign: 'right',
                    fontWeight: 650,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatBytes(item.size)}
                </td>
                <td
                  className="muted"
                  style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatDateTime(item.modifiedAt)}
                </td>
                <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                  <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={`预览 ${item.name}`}
                      title="全屏预览"
                      onClick={() => openLightbox(item)}
                    >
                      <Eye size={14} color="var(--accent)" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={`定位 ${item.name}`}
                      title="查看文件所在位置"
                      onClick={() => void window.tidyApi.showItemInFolder(item.path)}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={`清理 ${item.name}`}
                      title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                      onClick={() => setPendingDeletePaths([{ path: item.path, size: item.size }])}
                    >
                      <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div
      ref={containerRef}
      className="stack-md drop-zone-container"
      style={{ paddingBottom: inspectedItem ? 92 : 16 }}
      {...dropProps}
    >
      <FolderDropOverlay
        visible={isDragging}
        title="松开鼠标以载入目录 / 文件所在路径"
        subtitle="拖入任意文件夹或文件，立即在画廊中扫描展示其中图片与视频"
      />

      {/* Streamlined 2-Row Command Card */}
      <div className="card stack-sm" style={{ padding: '16px 18px', gap: 12 }}>
        {/* Row 1: Compact Scope Pills + Rescan */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
              扫描范围
            </span>
            <div className="pill-tabs">
              {SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`pill-tab ${scope === opt.id ? 'active' : ''}`}
                  title={opt.tip}
                  disabled={scanning}
                  onClick={() => void handleSelectScope(opt.id)}
                >
                  <span className="row" style={{ gap: 5 }}>
                    {opt.id === 'custom' && <FolderSearch size={13} aria-hidden="true" />}
                    {opt.label}
                  </span>
                </button>
              ))}
            </div>
            {scope === 'custom' && customDir && (
              <span
                className="badge badge-neutral mono truncate"
                style={{ maxWidth: 240, fontWeight: 500 }}
                title={customDir}
              >
                {customDir}
              </span>
            )}
          </div>

          <button
            type="button"
            className="btn btn-sm"
            disabled={scanning}
            onClick={() => void runScan(scope)}
          >
            <RefreshCw size={13} className={scanning ? 'spin' : ''} aria-hidden="true" />
            {scanning ? '扫描中...' : '重新扫描'}
          </button>
        </div>

        {/* Row 2: Unified Search + Media Segment + Sort/Size + Layout */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <div className="pill-tabs" style={{ fontVariantNumeric: 'tabular-nums' }}>
              <button
                type="button"
                className={`pill-tab ${mediaType === 'all' ? 'active' : ''}`}
                onClick={() => setMediaType('all')}
              >
                全部 ({totalCount})
              </button>
              <button
                type="button"
                className={`pill-tab ${mediaType === 'image' ? 'active' : ''}`}
                onClick={() => setMediaType('image')}
              >
                <span className="row" style={{ gap: 4 }}>
                  <ImageIcon size={13} aria-hidden="true" /> 图片 ({result?.imageCount || 0})
                </span>
              </button>
              <button
                type="button"
                className={`pill-tab ${mediaType === 'video' ? 'active' : ''}`}
                onClick={() => setMediaType('video')}
              >
                <span className="row" style={{ gap: 4 }}>
                  <Film size={13} aria-hidden="true" /> 视频 ({result?.videoCount || 0})
                </span>
              </button>
            </div>

            <div style={{ position: 'relative', width: 214 }}>
              <Search
                size={14}
                aria-hidden="true"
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
                style={{ height: 32, paddingLeft: 30, paddingRight: keyword ? 28 : 10, fontSize: 12.5 }}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="筛选文件名或目录..."
              />
              {keyword && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label="清空筛选关键词"
                  title="清空筛选"
                  onClick={() => setKeyword('')}
                  style={{
                    position: 'absolute',
                    right: 2,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 24,
                    height: 24,
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <select
              className="select"
              style={{ width: 138, height: 32, padding: '4px 8px' }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MediaSortBy)}
              aria-label="排序方式"
            >
              <option value="newest">时间：最新优先</option>
              <option value="oldest">时间：最早优先</option>
              <option value="largest">体积：从大到小</option>
              <option value="name">文件名 (A→Z)</option>
              <option value="ext">格式分组排序</option>
            </select>

            <select
              className="select"
              style={{ width: 116, height: 32, padding: '4px 8px' }}
              value={minSizeBytes}
              onChange={(e) => setMinSizeBytes(Number(e.target.value))}
              aria-label="最小体积过滤"
            >
              <option value={0}>体积不限</option>
              <option value={5 * 1024 * 1024}>大于 5 MB</option>
              <option value={20 * 1024 * 1024}>大于 20 MB</option>
              <option value={100 * 1024 * 1024}>大于 100 MB</option>
            </select>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <div className="pill-tabs">
              <button
                type="button"
                className={`pill-tab ${groupByMonth ? 'active' : ''}`}
                title="按年月时间轴分组"
                onClick={() => setGroupByMonth(true)}
              >
                <span className="row" style={{ gap: 4 }}>
                  <Calendar size={13} aria-hidden="true" /> 时间轴
                </span>
              </button>
              <button
                type="button"
                className={`pill-tab ${!groupByMonth ? 'active' : ''}`}
                title="不分组纯平铺"
                onClick={() => setGroupByMonth(false)}
              >
                <span className="row" style={{ gap: 4 }}>
                  <Layers size={13} aria-hidden="true" /> 纯平铺
                </span>
              </button>
            </div>

            <div className="pill-tabs">
              <button
                type="button"
                className={`pill-tab ${displayMode === 'grid' ? 'active' : ''}`}
                aria-label="网格视图"
                title="网格视图"
                onClick={() => setDisplayMode('grid')}
              >
                <span className="row" style={{ gap: 4 }}>
                  <LayoutGrid size={13} aria-hidden="true" /> 网格
                </span>
              </button>
              <button
                type="button"
                className={`pill-tab ${displayMode === 'list' ? 'active' : ''}`}
                aria-label="列表视图"
                title="列表视图"
                onClick={() => setDisplayMode('list')}
              >
                <span className="row" style={{ gap: 4 }}>
                  <LayoutList size={13} aria-hidden="true" /> 列表
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Summary Stat Strip + Batch Actions */}
        {result && (
          <div
            className="row-between"
            style={{
              paddingTop: 10,
              borderTop: '1px solid var(--border)',
              flexWrap: 'wrap',
              gap: 10,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <div className="row-wrap" style={{ gap: 8 }}>
              <span
                className="row"
                style={{
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                }}
              >
                <Sparkles size={12} color="var(--accent)" aria-hidden="true" />
                <span className="muted">总素材</span>
                <strong>{totalCount.toLocaleString()}</strong>
              </span>

              <span
                className="row"
                style={{
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  fontSize: 12,
                }}
              >
                <ImageIcon size={12} aria-hidden="true" />
                <span>图片</span>
                <strong>{result.imageCount.toLocaleString()}</strong>
                <span style={{ opacity: 0.85 }}>({formatBytes(result.imageBytes)})</span>
              </span>

              <span
                className="row"
                style={{
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  fontSize: 12,
                }}
              >
                <Film size={12} aria-hidden="true" />
                <span>视频</span>
                <strong>{result.videoCount.toLocaleString()}</strong>
                <span style={{ opacity: 0.85 }}>({formatBytes(result.videoBytes)})</span>
              </span>

              <span
                className="row"
                style={{
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                }}
              >
                <HardDrive size={12} color="var(--text-muted)" aria-hidden="true" />
                <span className="muted">总占用</span>
                <strong>{formatBytes(totalBytes)}</strong>
              </span>

              <span className="muted" style={{ fontSize: 11.5, marginLeft: 4 }}>
                展示 {visibleItems.length} / {filteredItems.length} 项 ·{' '}
                {formatDurationMs(result.durationMs)}
              </span>
            </div>

            <div className="row" style={{ gap: 8 }}>
              {visibleItems.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (checkedPaths.size > 0) {
                      setCheckedPaths(new Set());
                    } else {
                      setCheckedPaths(new Set(visibleItems.map((i) => i.path)));
                    }
                  }}
                >
                  {checkedPaths.size > 0 ? (
                    <Square size={13} aria-hidden="true" />
                  ) : (
                    <CheckSquare size={13} aria-hidden="true" />
                  )}
                  {checkedPaths.size > 0
                    ? `取消勾选 (${checkedPaths.size})`
                    : `勾选当前页 (${visibleItems.length})`}
                </button>
              )}

              {checkedSummary.items.length > 0 && (
                <button
                  type="button"
                  className={`btn btn-sm ${
                    deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'
                  }`}
                  onClick={() => setPendingDeletePaths(checkedSummary.items)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  批量清理 ({checkedSummary.items.length} 项 ·{' '}
                  {formatBytes(checkedSummary.bytes)})
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Loading State */}
      {scanning && !result && (
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <RefreshCw size={28} className="spin" color="var(--accent)" aria-hidden="true" />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            正在跨目录汇总你的全部图片与视频...
          </div>
        </div>
      )}

      {/* Empty State */}
      {!scanning && result && filteredItems.length === 0 && (
        <div className="card empty-state" style={{ padding: '54px 24px' }}>
          <div
            aria-hidden="true"
            style={{
              width: 58,
              height: 58,
              borderRadius: 16,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 4,
            }}
          >
            <ImageIcon size={28} />
          </div>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text-primary)' }}>
            当前筛选条件下没有找到图片或视频
          </div>
          <div className="muted" style={{ fontSize: 12.5, maxWidth: 440, lineHeight: 1.55 }}>
            可以切换上方的扫描范围（如「全用户目录」或「自定义目录」），或重置当前筛选条件重新查看。
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            {hasActiveFilters && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setMediaType('all');
                  setMinSizeBytes(0);
                  setKeyword('');
                }}
              >
                重置筛选条件
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleSelectScope('custom')}
            >
              <FolderSearch size={14} aria-hidden="true" />
              选择自定义目录扫描
            </button>
          </div>
        </div>
      )}

      {/* Grouped by Year-Month Timeline OR Flat Gallery */}
      {result && filteredItems.length > 0 && (
        <>
          {groupByMonth && groupedByMonth ? (
            <div className="stack-md">
              {groupedByMonth.map(([ym, items]) => {
                const groupBytes = items.reduce((s, i) => s + i.size, 0);
                return (
                  <div key={ym} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div
                      className="row-between"
                      style={{
                        padding: '10px 16px',
                        background: 'var(--bg-subtle)',
                        borderBottom: '1px solid var(--border)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <div className="row" style={{ gap: 8 }}>
                        <Calendar size={14} color="var(--accent)" aria-hidden="true" />
                        <strong style={{ fontSize: 13.5 }}>{formatYearMonthTitle(ym)}</strong>
                        <span className="badge badge-neutral">{items.length} 项</span>
                      </div>
                      <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                        合计 {formatBytes(groupBytes)}
                      </span>
                    </div>
                    {displayMode === 'grid' ? renderGridItems(items) : renderListItems(items)}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {displayMode === 'grid'
                ? renderGridItems(visibleItems)
                : renderListItems(visibleItems)}
            </div>
          )}

          {filteredItems.length > visibleLimit && (
            <div style={{ textAlign: 'center' }}>
              <button
                type="button"
                className="btn"
                onClick={() => setVisibleLimit((prev) => prev + 160)}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                加载更多（还有 {filteredItems.length - visibleLimit} 项）
              </button>
            </div>
          )}
        </>
      )}

      {/* Sleek Frosted Bottom Inspector Bar */}
      {inspectedItem && (
        <div
          className="media-inspector-bar"
          style={{
            backdropFilter: 'blur(14px)',
            padding: '11px 16px',
          }}
        >
          <div className="row" style={{ gap: 12, minWidth: 0, flex: 1 }}>
            <FileThumbnail
              path={inspectedItem.path}
              name={inspectedItem.name}
              isDirectory={false}
              category={inspectedItem.mediaType === 'image' ? 'images' : 'videos'}
              extension={inspectedItem.extension}
              variant="list"
            />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                className="row"
                style={{ gap: 8, fontVariantNumeric: 'tabular-nums' }}
              >
                <strong className="truncate" style={{ fontSize: 13.5 }}>
                  {inspectedItem.name}
                </strong>
                <span className="badge badge-info">
                  {inspectedItem.extension.toUpperCase()}
                </span>
                <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  {formatBytes(inspectedItem.size)} · {formatDateTime(inspectedItem.modifiedAt)}
                </span>
                <span
                  className="badge badge-neutral"
                  style={{ fontSize: 10.5, fontWeight: 600 }}
                  title="按下空格键快速全屏预览"
                >
                  Space 预览
                </span>
              </div>
              <div
                className="mono muted truncate"
                style={{ fontSize: 11.5, marginTop: 2 }}
                title={inspectedItem.path}
              >
                {inspectedItem.path}
              </div>
            </div>
          </div>

          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => openLightbox(inspectedItem)}
            >
              <Eye size={13} aria-hidden="true" />
              预览
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleCopyPath(inspectedItem.path)}
            >
              {copiedPath === inspectedItem.path ? (
                <Check size={13} color="var(--success)" aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
              {copiedPath === inspectedItem.path ? '已复制' : '复制路径'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void window.tidyApi.showItemInFolder(inspectedItem.path)}
            >
              <FolderOpen size={13} aria-hidden="true" />
              定位
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void window.tidyApi.openPath(inspectedItem.path)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              打开
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() =>
                setPendingDeletePaths([{ path: inspectedItem.path, size: inspectedItem.size }])
              }
            >
              <Trash2 size={13} aria-hidden="true" />
              清理
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label="关闭底部详情栏"
              title="关闭详情栏"
              onClick={() => setInspectedItem(null)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Universal Lightbox */}
      <FilePreviewModal
        paths={previewPaths}
        currentIndex={previewIndex}
        deleteMode={deleteMode}
        onChangeIndex={(nextIdx) => {
          setPreviewIndex(nextIdx);
          if (filteredItems[nextIdx]) {
            setInspectedItem(filteredItems[nextIdx]);
          }
        }}
        onClose={() => setPreviewIndex(-1)}
        onRequestDelete={(filePath, size) =>
          setPendingDeletePaths([{ path: filePath, size }])
        }
      />

      {/* Safe Delete Confirmation Modal */}
      <ConfirmDeleteModal
        open={pendingDeletePaths.length > 0}
        mode={deleteMode}
        itemCount={pendingDeletePaths.length}
        totalBytes={pendingDeletePaths.reduce((s, p) => s + p.size, 0)}
        samplePaths={pendingDeletePaths.map((p) => p.path)}
        busy={deleting}
        onCancel={() => setPendingDeletePaths([])}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
