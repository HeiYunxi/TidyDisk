import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Clock,
  Eye,
  FileStack,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  LayoutGrid,
  LayoutList,
  PieChart,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AnalysisResult,
  DeleteMode,
  FileNode,
  QuickDirectory,
} from '../types/electron';
import {
  FILE_CATEGORY_COLORS,
  formatBytes,
  formatDateTime,
  formatDurationMs,
} from '../utils/format';
import { useFolderDrop } from '../hooks/useFolderDrop';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { DiskTreemap } from './DiskTreemap';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';
import { FolderDropOverlay } from './FolderDropOverlay';
import { useToast } from './ToastProvider';

interface AnalyzerViewProps {
  initialPath?: string;
  quickDirs: QuickDirectory[];
  deleteMode: DeleteMode;
  onCleaned: () => void;
  onOpenInTerminal?: (cwd?: string, command?: string, runImmediately?: boolean) => void;
}

export const AnalyzerView: React.FC<AnalyzerViewProps> = ({
  initialPath,
  quickDirs,
  deleteMode,
  onCleaned,
  onOpenInTerminal,
}) => {
  const toast = useToast();
  const [targetPath, setTargetPath] = useState(initialPath || '');
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [viewMode, setViewMode] = useState<'tree' | 'treemap' | 'large'>('tree');
  const [displayMode, setDisplayMode] = useState<'list' | 'grid'>('list');
  const [nodeStack, setNodeStack] = useState<FileNode[]>([]);

  const [pendingDelete, setPendingDelete] = useState<FileNode[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [previewState, setPreviewState] = useState<{ paths: string[]; index: number }>({
    paths: [],
    index: -1,
  });

  const openPreview = (list: FileNode[], target: FileNode) => {
    const filePaths = list.filter((n) => !n.isDirectory).map((n) => n.path);
    const idx = filePaths.indexOf(target.path);
    if (idx >= 0) {
      setPreviewState({ paths: filePaths, index: idx });
    }
  };

  const runAnalysis = useCallback(async (dirPath: string) => {
    if (!dirPath) return;
    setTargetPath(dirPath);
    setScanning(true);
    try {
      const res = await window.tidyApi.analyzeDirectory(dirPath);
      setResult(res);
      setNodeStack([res.tree]);
    } finally {
      setScanning(false);
    }
  }, []);

  const { isDragging, dropProps } = useFolderDrop({
    disabled: scanning,
    onDropFolder: (dir) => {
      toast.info(`已载入目录，开始空间分析：${dir}`);
      void runAnalysis(dir);
    },
  });

  useEffect(() => {
    if (initialPath) {
      void runAnalysis(initialPath);
    }
  }, [initialPath, runAnalysis]);

  const handleSelectFolder = async () => {
    const picked = await window.tidyApi.selectFolder(targetPath || undefined);
    if (picked) {
      await runAnalysis(picked);
    }
  };

  const currentNode = nodeStack[nodeStack.length - 1] || result?.tree || null;

  const handleDrillInto = (child: FileNode) => {
    if (child.isDirectory && child.children) {
      setNodeStack((prev) => [...prev, child]);
    } else if (child.isDirectory) {
      // Deeper than cached depth: re-analyze directly from that subfolder
      void runAnalysis(child.path);
    }
  };

  const handleConfirmDelete = async () => {
    if (pendingDelete.length === 0) return;
    setDeleting(true);
    try {
      const execRes = await window.tidyApi.executeCleanup(
        pendingDelete.map((n) => n.path),
        deleteMode
      );
      setPendingDelete([]);
      if (execRes.deletedCount > 0) {
        toast.success(
          `已清理 ${execRes.deletedCount} 项，释放 ${formatBytes(execRes.freedBytes)}`
        );
      } else if (execRes.failed.length > 0) {
        toast.warning(execRes.failed[0]?.error || '清理失败');
      }
      onCleaned();
      if (targetPath) {
        await runAnalysis(targetPath);
      }
    } finally {
      setDeleting(false);
    }
  };

  const renderBreadcrumb = () => (
    <div
      className="row-between"
      style={{
        padding: '10px 16px',
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg-subtle)',
        flexWrap: 'wrap',
        gap: 8,
      }}
    >
      <div className="row-wrap" style={{ gap: 4 }}>
        {nodeStack.map((node, idx) => {
          const isCurrent = idx === nodeStack.length - 1;
          return (
            <React.Fragment key={node.path}>
              {idx > 0 && <ChevronRight size={14} className="muted" aria-hidden="true" />}
              <button
                type="button"
                className={`btn btn-sm ${isCurrent ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setNodeStack(nodeStack.slice(0, idx + 1))}
              >
                {idx === 0 && <Folder size={13} aria-hidden="true" />}
                {node.name}
              </button>
            </React.Fragment>
          );
        })}
      </div>
      {currentNode && (
        <div className="row" style={{ gap: 8 }}>
          <span className="muted" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
            当前层合计 <strong style={{ color: 'var(--text-primary)' }}>{formatBytes(currentNode.size)}</strong> ·{' '}
            {(currentNode.children || []).length} 项
          </span>
          {onOpenInTerminal && (
            <button
              type="button"
              className="btn btn-sm"
              title="在终端中打开当前目录"
              aria-label="在终端中打开当前目录"
              onClick={() => onOpenInTerminal(currentNode.path)}
            >
              <Terminal size={13} aria-hidden="true" />
              <span>终端</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="stack-md drop-zone-container" {...dropProps}>
      <FolderDropOverlay
        visible={isDragging}
        title="松开以分析目录"
        subtitle="拖入文件夹即可开始空间分析"
      />

      {/* Top Command Bar: Path Input + Quick Directories */}
      <div className="card stack-sm" style={{ padding: '16px 18px' }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 300px' }}>
            <Folder
              size={15}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              className="input mono"
              style={{ paddingLeft: 34, height: 38 }}
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && targetPath && !scanning) {
                  void runAnalysis(targetPath);
                }
              }}
              placeholder="输入或选择目录路径..."
            />
          </div>
          <button
            type="button"
            className="btn"
            style={{ height: 38 }}
            onClick={handleSelectFolder}
            disabled={scanning}
          >
            <FolderSearch size={15} aria-hidden="true" />
            浏览目录
          </button>
          {onOpenInTerminal && (
            <button
              type="button"
              className="btn btn-icon"
              style={{ height: 38, width: 38 }}
              disabled={!targetPath}
              title="在终端中打开"
              aria-label="在终端中打开"
              onClick={() => onOpenInTerminal(targetPath)}
            >
              <Terminal size={15} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 38 }}
            disabled={!targetPath || scanning}
            onClick={() => runAnalysis(targetPath)}
          >
            <RefreshCw size={15} className={scanning ? 'spin' : ''} aria-hidden="true" />
            {scanning ? '分析中...' : '开始分析'}
          </button>
        </div>

        <div className="row-wrap" style={{ gap: 6, paddingTop: 2 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            快捷目录：
          </span>
          {quickDirs
            .filter((d) => d.exists)
            .map((dir) => (
              <button
                key={dir.id}
                type="button"
                className={`btn btn-sm ${targetPath === dir.path ? 'btn-primary' : ''}`}
                disabled={scanning}
                onClick={() => runAnalysis(dir.path)}
              >
                {dir.label}
              </button>
            ))}
        </div>
      </div>

      {/* Empty State */}
      {!result && !scanning && (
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
            <HardDrive size={26} />
          </div>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text-primary)' }}>
            分析目录空间占用
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 8 }}
            onClick={handleSelectFolder}
          >
            <FolderSearch size={15} aria-hidden="true" />
            选择目录
          </button>
        </div>
      )}

      {/* Scanning State */}
      {scanning && (
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <RefreshCw size={28} className="spin" color="var(--accent)" aria-hidden="true" />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            正在分析目录...
          </div>
          <div className="mono muted" style={{ fontSize: 12 }}>
            {targetPath}
          </div>
        </div>
      )}

      {/* Analysis Workspace */}
      {result && !scanning && (
        <>
          {/* Storage Hero Summary Card */}
          <div className="card stack-md" style={{ padding: '18px 20px' }}>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 14 }}>
              {/* Key Metrics Strip */}
              <div className="row-wrap" style={{ gap: 20 }}>
                <div className="row" style={{ gap: 12 }}>
                  <div
                    aria-hidden="true"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <PieChart size={22} />
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      目录总占用
                    </div>
                    <div
                      style={{
                        fontSize: 26,
                        fontWeight: 800,
                        letterSpacing: '-0.02em',
                        lineHeight: 1.15,
                        color: 'var(--text-primary)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatBytes(result.totalSize)}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    width: 1,
                    height: 36,
                    background: 'var(--border)',
                  }}
                />

                <div className="row-wrap" style={{ gap: 14, fontVariantNumeric: 'tabular-nums' }}>
                  <div
                    style={{
                      padding: '6px 12px',
                      borderRadius: 10,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="row muted" style={{ fontSize: 11, gap: 4 }}>
                      <FileStack size={12} aria-hidden="true" />
                      文件 / 子目录
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                      {result.totalFiles.toLocaleString()} 文件 · {result.totalFolders.toLocaleString()} 文件夹
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '6px 12px',
                      borderRadius: 10,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="row muted" style={{ fontSize: 11, gap: 4 }}>
                      <Clock size={12} aria-hidden="true" />
                      扫描耗时
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                      {formatDurationMs(result.durationMs)}
                      {result.truncated && (
                        <span className="badge badge-moderate" style={{ marginLeft: 6 }}>
                          已截断
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* View Mode Switchers */}
              <div className="row-wrap" style={{ gap: 8 }}>
                <div className="pill-tabs">
                  <button
                    type="button"
                    className={`pill-tab ${viewMode === 'tree' ? 'active' : ''}`}
                    onClick={() => setViewMode('tree')}
                  >
                    目录钻取
                  </button>
                  <button
                    type="button"
                    className={`pill-tab ${viewMode === 'treemap' ? 'active' : ''}`}
                    onClick={() => setViewMode('treemap')}
                  >
                    矩形树图
                  </button>
                  <button
                    type="button"
                    className={`pill-tab ${viewMode === 'large' ? 'active' : ''}`}
                    onClick={() => setViewMode('large')}
                  >
                    大文件 Top {result.topLargeFiles.length}
                  </button>
                </div>

                {viewMode !== 'treemap' && (
                  <div className="pill-tabs">
                    <button
                      type="button"
                      className={`pill-tab ${displayMode === 'list' ? 'active' : ''}`}
                      title="列表视图（含缩略图）"
                      onClick={() => setDisplayMode('list')}
                    >
                      <span className="row" style={{ gap: 4 }}>
                        <LayoutList size={14} aria-hidden="true" /> 列表
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`pill-tab ${displayMode === 'grid' ? 'active' : ''}`}
                      title="网格画廊视图（直接预览缩略图）"
                      onClick={() => setDisplayMode('grid')}
                    >
                      <span className="row" style={{ gap: 4 }}>
                        <LayoutGrid size={14} aria-hidden="true" /> 网格
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Smooth Rounded Multi-Segment Category Bar */}
            <div className="stack-sm" style={{ gap: 10 }}>
              <div
                className="progress-track"
                style={{
                  height: 12,
                  borderRadius: 99,
                  gap: 2,
                  padding: 1,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                {result.categories.map((cat) => (
                  <div
                    key={cat.category}
                    title={`${cat.label}: ${formatBytes(cat.size)} (${cat.percent}%)`}
                    style={{
                      width: `${Math.max(cat.percent, 0.8)}%`,
                      background: FILE_CATEGORY_COLORS[cat.category],
                      height: '100%',
                      borderRadius: 99,
                    }}
                  />
                ))}
              </div>

              <div
                className="row-wrap"
                style={{ gap: 10, fontVariantNumeric: 'tabular-nums' }}
              >
                {result.categories.map((cat) => (
                  <div
                    key={cat.category}
                    className="row"
                    style={{
                      gap: 6,
                      fontSize: 12,
                      padding: '3px 9px',
                      borderRadius: 99,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: FILE_CATEGORY_COLORS[cat.category],
                        display: 'inline-block',
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ color: 'var(--text-secondary)' }}>{cat.label}</span>
                    <strong style={{ color: 'var(--text-primary)' }}>{formatBytes(cat.size)}</strong>
                    <span className="muted">{cat.percent}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Drill-down Directory Explorer */}
          {viewMode === 'tree' && currentNode && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {renderBreadcrumb()}

              {displayMode === 'list' ? (
                <div style={{ overflowX: 'auto' }}>
                  <table className="list-table">
                    <thead>
                      <tr>
                        <th>名称</th>
                        <th style={{ width: 240 }}>占比可视化</th>
                        <th style={{ width: 108, textAlign: 'right' }}>大小</th>
                        <th style={{ width: 92, textAlign: 'right' }}>项目数</th>
                        <th style={{ width: 148, textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(currentNode.children || []).map((child) => {
                        const pct =
                          currentNode.size > 0
                            ? Math.min(100, (child.size / currentNode.size) * 100)
                            : 0;
                        return (
                          <tr key={child.path}>
                            <td style={{ maxWidth: 380 }}>
                              <div
                                className="row"
                                style={{ cursor: 'pointer', gap: 10 }}
                                onClick={() => {
                                  if (child.isDirectory) {
                                    handleDrillInto(child);
                                  } else {
                                    openPreview(currentNode.children || [], child);
                                  }
                                }}
                              >
                                <FileThumbnail
                                  path={child.path}
                                  name={child.name}
                                  isDirectory={child.isDirectory}
                                  category={child.category}
                                  extension={child.extension}
                                  variant="list"
                                />
                                <span
                                  className="truncate"
                                  style={{
                                    fontWeight: child.isDirectory ? 600 : 500,
                                    color: child.isDirectory
                                      ? 'var(--accent)'
                                      : 'var(--text-primary)',
                                  }}
                                  title={child.isDirectory ? child.path : `点击预览：${child.path}`}
                                >
                                  {child.name}
                                </span>
                              </div>
                            </td>
                            <td>
                              <div
                                className="row"
                                style={{ gap: 10, fontVariantNumeric: 'tabular-nums' }}
                              >
                                <div className="progress-track" style={{ height: 7, flex: 1 }}>
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${pct}%`,
                                      background: child.isDirectory
                                        ? 'var(--accent)'
                                        : FILE_CATEGORY_COLORS[child.category],
                                      borderRadius: 99,
                                    }}
                                  />
                                </div>
                                <span
                                  className="muted"
                                  style={{ width: 44, textAlign: 'right', fontSize: 12 }}
                                >
                                  {pct.toFixed(1)}%
                                </span>
                              </div>
                            </td>
                            <td
                              style={{
                                textAlign: 'right',
                                fontWeight: 650,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {formatBytes(child.size)}
                            </td>
                            <td
                              className="muted"
                              style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                            >
                              {child.isDirectory ? `${child.itemCount.toLocaleString()}` : '-'}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                                {!child.isDirectory && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-icon"
                                    aria-label={`预览 ${child.name}`}
                                    title="快速预览"
                                    onClick={() => openPreview(currentNode.children || [], child)}
                                  >
                                    <Eye size={14} color="var(--accent)" aria-hidden="true" />
                                  </button>
                                )}
                                {child.isDirectory && onOpenInTerminal && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-icon"
                                    aria-label={`在终端中打开 ${child.name}`}
                                    title="在终端中打开"
                                    onClick={() => onOpenInTerminal(child.path)}
                                  >
                                    <Terminal size={14} aria-hidden="true" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon"
                                  aria-label={`定位 ${child.name}`}
                                  title="在文件夹中显示"
                                  onClick={() => window.tidyApi.showItemInFolder(child.path)}
                                >
                                  <FolderOpen size={14} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon"
                                  aria-label={`清理 ${child.name}`}
                                  title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                                  onClick={() => setPendingDelete([child])}
                                >
                                  <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {(!currentNode.children || currentNode.children.length === 0) && (
                        <tr>
                          <td
                            colSpan={5}
                            style={{ textAlign: 'center', padding: 32 }}
                            className="muted"
                          >
                            空目录
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="media-grid">
                  {(currentNode.children || []).map((child) => {
                    const pct =
                      currentNode.size > 0
                        ? Math.min(100, (child.size / currentNode.size) * 100)
                        : 0;
                    return (
                      <div
                        key={child.path}
                        className="media-card"
                        onClick={() => {
                          if (child.isDirectory) handleDrillInto(child);
                          else openPreview(currentNode.children || [], child);
                        }}
                      >
                        <FileThumbnail
                          path={child.path}
                          name={child.name}
                          isDirectory={child.isDirectory}
                          category={child.category}
                          extension={child.extension}
                          variant="grid"
                        />
                        <span
                          className="media-card-size"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatBytes(child.size)}
                        </span>
                        <div
                          className="media-card-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {child.isDirectory && onOpenInTerminal && (
                            <button
                              type="button"
                              className="media-card-action-btn"
                              aria-label={`在终端中打开 ${child.name}`}
                              title="在终端中打开"
                              onClick={() => onOpenInTerminal(child.path)}
                            >
                              <Terminal size={13} aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="media-card-action-btn"
                            aria-label={`定位 ${child.name}`}
                            title="在文件夹中显示"
                            onClick={() => window.tidyApi.showItemInFolder(child.path)}
                          >
                            <FolderOpen size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="media-card-action-btn danger"
                            aria-label={`清理 ${child.name}`}
                            title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                            onClick={() => setPendingDelete([child])}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                        <div className="media-card-body">
                          <div className="media-card-name" title={child.name}>
                            {child.name}
                          </div>
                          <div
                            className="media-card-meta"
                            style={{ fontVariantNumeric: 'tabular-nums' }}
                          >
                            <span>
                              {child.isDirectory ? `${child.itemCount} 项` : `${pct.toFixed(1)}%`}
                            </span>
                            <span>{formatDateTime(child.modifiedAt).slice(0, 10)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {(!currentNode.children || currentNode.children.length === 0) && (
                    <div
                      className="muted"
                      style={{ padding: 28, gridColumn: '1 / -1', textAlign: 'center' }}
                    >
                      空目录
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Interactive Squarified Disk Treemap */}
          {viewMode === 'treemap' && currentNode && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {renderBreadcrumb()}

              <DiskTreemap
                root={currentNode}
                onDrillInto={handleDrillInto}
                onPreviewFile={(file) => openPreview(currentNode.children || [], file)}
              />
            </div>
          )}

          {/* Top Large Files */}
          {viewMode === 'large' && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {displayMode === 'list' ? (
                <div style={{ overflowX: 'auto' }}>
                  <table className="list-table">
                    <thead>
                      <tr>
                        <th style={{ width: 46, textAlign: 'center' }}>#</th>
                        <th>文件名称与路径</th>
                        <th style={{ width: 152 }}>修改时间</th>
                        <th style={{ width: 112, textAlign: 'right' }}>体积</th>
                        <th style={{ width: 122, textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.topLargeFiles.map((file, idx) => (
                        <tr key={file.path}>
                          <td
                            className="muted"
                            style={{
                              textAlign: 'center',
                              fontWeight: 600,
                              fontSize: 12,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {idx + 1}
                          </td>
                          <td
                            style={{ maxWidth: 440, cursor: 'pointer' }}
                            onClick={() => openPreview(result.topLargeFiles, file)}
                          >
                            <div className="row" style={{ gap: 10 }}>
                              <FileThumbnail
                                path={file.path}
                                name={file.name}
                                isDirectory={false}
                                category={file.category}
                                extension={file.extension}
                                variant="list"
                              />
                              <div style={{ minWidth: 0 }}>
                                <div className="truncate" style={{ fontWeight: 600 }}>
                                  {file.name}
                                </div>
                                <div className="mono muted truncate">{file.path}</div>
                              </div>
                            </div>
                          </td>
                          <td
                            className="muted"
                            style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                          >
                            {formatDateTime(file.modifiedAt)}
                          </td>
                          <td
                            style={{
                              textAlign: 'right',
                              fontWeight: 700,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatBytes(file.size)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                aria-label={`预览 ${file.name}`}
                                title="快速预览"
                                onClick={() => openPreview(result.topLargeFiles, file)}
                              >
                                <Eye size={14} color="var(--accent)" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                aria-label={`定位 ${file.name}`}
                                title="在文件夹中显示"
                                onClick={() => window.tidyApi.showItemInFolder(file.path)}
                              >
                                <FolderOpen size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                aria-label={`清理 ${file.name}`}
                                title="清理此文件"
                                onClick={() => setPendingDelete([file])}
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
                  {result.topLargeFiles.map((file) => (
                    <div
                      key={file.path}
                      className="media-card"
                      onClick={() => openPreview(result.topLargeFiles, file)}
                    >
                      <FileThumbnail
                        path={file.path}
                        name={file.name}
                        isDirectory={false}
                        category={file.category}
                        extension={file.extension}
                        variant="grid"
                      />
                      <span
                        className="media-card-size"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatBytes(file.size)}
                      </span>
                      <div
                        className="media-card-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="media-card-action-btn"
                          aria-label={`定位 ${file.name}`}
                          title="在文件夹中显示"
                          onClick={() => window.tidyApi.showItemInFolder(file.path)}
                        >
                          <FolderOpen size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="media-card-action-btn danger"
                          aria-label={`清理 ${file.name}`}
                          title="清理此文件"
                          onClick={() => setPendingDelete([file])}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="media-card-body">
                        <div className="media-card-name" title={file.path}>
                          {file.name}
                        </div>
                        <div
                          className="media-card-meta"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          <span className="truncate">
                            {formatDateTime(file.modifiedAt).slice(0, 10)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <FilePreviewModal
        paths={previewState.paths}
        currentIndex={previewState.index}
        deleteMode={deleteMode}
        onChangeIndex={(idx) => setPreviewState((prev) => ({ ...prev, index: idx }))}
        onClose={() => setPreviewState({ paths: [], index: -1 })}
        onRequestDelete={(filePath, size) =>
          setPendingDelete([
            {
              name: filePath.split(/[\\/]/).pop() || filePath,
              path: filePath,
              size,
              isDirectory: false,
              extension: '',
              category: 'other',
              modifiedAt: Date.now(),
              itemCount: 1,
            },
          ])
        }
      />

      <ConfirmDeleteModal
        open={pendingDelete.length > 0}
        mode={deleteMode}
        itemCount={pendingDelete.length}
        totalBytes={pendingDelete.reduce((s, n) => s + n.size, 0)}
        samplePaths={pendingDelete.map((n) => n.path)}
        busy={deleting}
        onCancel={() => setPendingDelete([])}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
