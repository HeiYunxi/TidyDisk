import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Eye,
  FolderOpen,
  FolderSearch,
  HardDrive,
  LayoutGrid,
  LayoutList,
  RefreshCw,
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
}

export const AnalyzerView: React.FC<AnalyzerViewProps> = ({
  initialPath,
  quickDirs,
  deleteMode,
  onCleaned,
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

  return (
    <div className="stack-md drop-zone-container" {...dropProps}>
      <FolderDropOverlay
        visible={isDragging}
        title="松开鼠标以载入目录 / 文件所在路径"
        subtitle="拖入任意文件夹或文件，立即分析目录空间占用"
      />
      {/* Directory Picker & Quick Shortcuts */}
      <div className="card stack-sm">
        <div className="row" style={{ gap: 10 }}>
          <input
            className="input mono"
            value={targetPath}
            onChange={(e) => setTargetPath(e.target.value)}
            placeholder="选择或输入要分析的目录路径（例如 Downloads、Desktop 或外接硬盘）"
          />
          <button className="btn" onClick={handleSelectFolder} disabled={scanning}>
            <FolderSearch size={15} />
            浏览目录
          </button>
          <button
            className="btn btn-primary"
            disabled={!targetPath || scanning}
            onClick={() => runAnalysis(targetPath)}
          >
            <RefreshCw size={15} className={scanning ? 'spin' : ''} />
            {scanning ? '分析中...' : '开始分析'}
          </button>
        </div>

        <div className="row-wrap">
          <span className="muted" style={{ fontSize: 12 }}>
            快捷目录：
          </span>
          {quickDirs
            .filter((d) => d.exists)
            .map((dir) => (
              <button
                key={dir.id}
                className={`btn btn-sm ${targetPath === dir.path ? 'btn-primary' : ''}`}
                disabled={scanning}
                onClick={() => runAnalysis(dir.path)}
              >
                {dir.label}
              </button>
            ))}
        </div>
      </div>

      {!result && !scanning && (
        <div className="card empty-state">
          <HardDrive size={34} color="var(--accent)" />
          <div style={{ fontWeight: 650, fontSize: 16, color: 'var(--text-primary)' }}>
            目录空间占用可视化分析
          </div>
          <div style={{ maxWidth: 460, fontSize: 13 }}>
            点击上方快捷目录（如“下载”或“桌面”）或选择任意文件夹，即可查看各子目录占用比例、文件类型分布及 Top 50 超大文件。
          </div>
        </div>
      )}

      {scanning && (
        <div className="card empty-state">
          <RefreshCw size={28} className="spin" color="var(--accent)" />
          <div>正在高速扫描目录树与文件体积，请稍候...</div>
        </div>
      )}

      {result && !scanning && (
        <>
          {/* Category Stacked Distribution */}
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="row" style={{ gap: 18 }}>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    目录总占用
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 750 }}>
                    {formatBytes(result.totalSize)}
                  </div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    文件 / 子目录
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 650 }}>
                    {result.totalFiles.toLocaleString()} 文件 ·{' '}
                    {result.totalFolders.toLocaleString()} 文件夹
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  耗时 {formatDurationMs(result.durationMs)}
                  {result.truncated ? '（已达单次上限，部分深层文件未计入）' : ''}
                </div>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <div className="pill-tabs">
                  <button
                    className={`pill-tab ${viewMode === 'tree' ? 'active' : ''}`}
                    onClick={() => setViewMode('tree')}
                  >
                    目录占比钻取
                  </button>
                  <button
                    className={`pill-tab ${viewMode === 'treemap' ? 'active' : ''}`}
                    onClick={() => setViewMode('treemap')}
                  >
                    矩形树图
                  </button>
                  <button
                    className={`pill-tab ${viewMode === 'large' ? 'active' : ''}`}
                    onClick={() => setViewMode('large')}
                  >
                    超大文件 Top {result.topLargeFiles.length}
                  </button>
                </div>

                {viewMode !== 'treemap' && (
                  <div className="pill-tabs">
                    <button
                      className={`pill-tab ${displayMode === 'list' ? 'active' : ''}`}
                      title="列表视图（含缩略图）"
                      onClick={() => setDisplayMode('list')}
                    >
                      <span className="row" style={{ gap: 4 }}>
                        <LayoutList size={14} /> 列表
                      </span>
                    </button>
                    <button
                      className={`pill-tab ${displayMode === 'grid' ? 'active' : ''}`}
                      title="网格画廊视图（直接预览缩略图）"
                      onClick={() => setDisplayMode('grid')}
                    >
                      <span className="row" style={{ gap: 4 }}>
                        <LayoutGrid size={14} /> 网格
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Stacked Category Bar */}
            <div className="progress-track" style={{ height: 14 }}>
              {result.categories.map((cat) => (
                <div
                  key={cat.category}
                  title={`${cat.label}: ${formatBytes(cat.size)} (${cat.percent}%)`}
                  style={{
                    width: `${Math.max(cat.percent, 0.6)}%`,
                    background: FILE_CATEGORY_COLORS[cat.category],
                    height: '100%',
                  }}
                />
              ))}
            </div>

            <div className="row-wrap" style={{ gap: 14, marginTop: 4 }}>
              {result.categories.map((cat) => (
                <div key={cat.category} className="row" style={{ gap: 6, fontSize: 12.5 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: FILE_CATEGORY_COLORS[cat.category],
                      display: 'inline-block',
                    }}
                  />
                  <span>{cat.label}</span>
                  <strong>{formatBytes(cat.size)}</strong>
                  <span className="muted">({cat.percent}%)</span>
                </div>
              ))}
            </div>
          </div>

          {/* Drill-down Directory Explorer */}
          {viewMode === 'tree' && currentNode && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                className="row-wrap"
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border)',
                  background: 'var(--bg-subtle)',
                }}
              >
                {nodeStack.map((node, idx) => (
                  <React.Fragment key={node.path}>
                    {idx > 0 && <ChevronRight size={14} className="muted" />}
                    <button
                      className={`btn btn-sm ${
                        idx === nodeStack.length - 1 ? 'btn-primary' : 'btn-ghost'
                      }`}
                      onClick={() => setNodeStack(nodeStack.slice(0, idx + 1))}
                    >
                      {node.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              {displayMode === 'list' ? (
                <table className="list-table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th style={{ width: 230 }}>占比可视化</th>
                      <th style={{ width: 100, textAlign: 'right' }}>大小</th>
                      <th style={{ width: 90, textAlign: 'right' }}>项目数</th>
                      <th style={{ width: 118, textAlign: 'right' }}>操作</th>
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
                          <td style={{ maxWidth: 360 }}>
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
                            <div className="row" style={{ gap: 8 }}>
                              <div className="progress-track" style={{ height: 8, flex: 1 }}>
                                <div
                                  className="progress-fill"
                                  style={{
                                    width: `${pct}%`,
                                    background: child.isDirectory
                                      ? 'var(--accent)'
                                      : FILE_CATEGORY_COLORS[child.category],
                                  }}
                                />
                              </div>
                              <span
                                className="muted"
                                style={{ width: 40, textAlign: 'right', fontSize: 12 }}
                              >
                                {pct.toFixed(1)}%
                              </span>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 650 }}>
                            {formatBytes(child.size)}
                          </td>
                          <td className="muted" style={{ textAlign: 'right' }}>
                            {child.isDirectory ? `${child.itemCount}` : '-'}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                              {!child.isDirectory && (
                                <button
                                  className="btn btn-ghost btn-icon"
                                  title="快速预览"
                                  onClick={() => openPreview(currentNode.children || [], child)}
                                >
                                  <Eye size={14} color="var(--accent)" />
                                </button>
                              )}
                              <button
                                className="btn btn-ghost btn-icon"
                                title="在文件夹中显示"
                                onClick={() => window.tidyApi.showItemInFolder(child.path)}
                              >
                                <FolderOpen size={14} />
                              </button>
                              <button
                                className="btn btn-ghost btn-icon"
                                title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                                onClick={() => setPendingDelete([child])}
                              >
                                <Trash2 size={14} color="var(--danger)" />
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
                          style={{ textAlign: 'center', padding: 28 }}
                          className="muted"
                        >
                          该目录下没有可展示的子项
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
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
                        <span className="media-card-size">{formatBytes(child.size)}</span>
                        <div
                          className="media-card-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            className="media-card-action-btn"
                            title="在文件夹中显示"
                            onClick={() => window.tidyApi.showItemInFolder(child.path)}
                          >
                            <FolderOpen size={13} />
                          </button>
                          <button
                            className="media-card-action-btn danger"
                            title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                            onClick={() => setPendingDelete([child])}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="media-card-body">
                          <div className="media-card-name" title={child.name}>
                            {child.name}
                          </div>
                          <div className="media-card-meta">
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
                    <div className="muted" style={{ padding: 24, gridColumn: '1 / -1', textAlign: 'center' }}>
                      该目录下没有可展示的子项
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Interactive Squarified Disk Treemap */}
          {viewMode === 'treemap' && currentNode && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                className="row-wrap"
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border)',
                  background: 'var(--bg-subtle)',
                }}
              >
                {nodeStack.map((node, idx) => (
                  <React.Fragment key={node.path}>
                    {idx > 0 && <ChevronRight size={14} className="muted" />}
                    <button
                      className={`btn btn-sm ${
                        idx === nodeStack.length - 1 ? 'btn-primary' : 'btn-ghost'
                      }`}
                      onClick={() => setNodeStack(nodeStack.slice(0, idx + 1))}
                    >
                      {node.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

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
                <table className="list-table">
                  <thead>
                    <tr>
                      <th>文件名称与路径</th>
                      <th style={{ width: 150 }}>修改时间</th>
                      <th style={{ width: 110, textAlign: 'right' }}>体积</th>
                      <th style={{ width: 118, textAlign: 'right' }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.topLargeFiles.map((file) => (
                      <tr key={file.path}>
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
                        <td className="muted" style={{ fontSize: 12 }}>
                          {formatDateTime(file.modifiedAt)}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>
                          {formatBytes(file.size)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                            <button
                              className="btn btn-ghost btn-icon"
                              title="快速预览"
                              onClick={() => openPreview(result.topLargeFiles, file)}
                            >
                              <Eye size={14} color="var(--accent)" />
                            </button>
                            <button
                              className="btn btn-ghost btn-icon"
                              title="在文件夹中显示"
                              onClick={() => window.tidyApi.showItemInFolder(file.path)}
                            >
                              <FolderOpen size={14} />
                            </button>
                            <button
                              className="btn btn-ghost btn-icon"
                              title="清理此文件"
                              onClick={() => setPendingDelete([file])}
                            >
                              <Trash2 size={14} color="var(--danger)" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
                      <span className="media-card-size">{formatBytes(file.size)}</span>
                      <div
                        className="media-card-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          className="media-card-action-btn"
                          title="在文件夹中显示"
                          onClick={() => window.tidyApi.showItemInFolder(file.path)}
                        >
                          <FolderOpen size={13} />
                        </button>
                        <button
                          className="media-card-action-btn danger"
                          title="清理此文件"
                          onClick={() => setPendingDelete([file])}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <div className="media-card-body">
                        <div className="media-card-name" title={file.path}>
                          {file.name}
                        </div>
                        <div className="media-card-meta">
                          <span className="truncate">{formatDateTime(file.modifiedAt).slice(0, 10)}</span>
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
