import React, { useCallback, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  Folder,
  FolderMinus,
  FolderOpen,
  FolderSearch,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-react';
import type {
  DeleteMode,
  DuplicateScanResult,
  QuickDirectory,
} from '../types/electron';
import { formatBytes, formatDateTime, formatDurationMs } from '../utils/format';
import { useFolderDrop } from '../hooks/useFolderDrop';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';
import { FolderDropOverlay } from './FolderDropOverlay';
import { useToast } from './ToastProvider';

interface DuplicatesViewProps {
  quickDirs: QuickDirectory[];
  deleteMode: DeleteMode;
  onCleaned: () => void;
}

export const DuplicatesView: React.FC<DuplicatesViewProps> = ({
  quickDirs,
  deleteMode,
  onCleaned,
}) => {
  const toast = useToast();
  const [targetPath, setTargetPath] = useState('');
  const [minSizeBytes, setMinSizeBytes] = useState(1024);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [subTab, setSubTab] = useState<'duplicates' | 'empty'>('duplicates');

  const [selectedDupPaths, setSelectedDupPaths] = useState<Set<string>>(new Set());
  const [selectedEmptyDirs, setSelectedEmptyDirs] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{ paths: string[]; index: number }>({
    paths: [],
    index: -1,
  });

  const runScan = useCallback(
    async (dirPath: string) => {
      if (!dirPath) return;
      setTargetPath(dirPath);
      setScanning(true);
      setFeedback(null);
      try {
        const res = await window.tidyApi.scanDuplicates(dirPath, {
          minSizeBytes,
          ignoreHidden: true,
        });
        setResult(res);
        setSelectedDupPaths(new Set());
        setSelectedEmptyDirs(new Set());
      } finally {
        setScanning(false);
      }
    },
    [minSizeBytes]
  );

  const { isDragging, dropProps } = useFolderDrop({
    disabled: scanning,
    onDropFolder: (dir) => {
      toast.info(`已载入目录，开始查重扫描：${dir}`);
      void runScan(dir);
    },
  });

  const handleBrowse = async () => {
    const picked = await window.tidyApi.selectFolder(targetPath || undefined);
    if (picked) {
      await runScan(picked);
    }
  };

  const smartSelect = (keepStrategy: 'newest' | 'oldest' | 'shortest') => {
    if (!result) return;
    const next = new Set<string>();
    for (const group of result.groups) {
      const sorted = [...group.files].sort((a, b) => {
        if (keepStrategy === 'newest') return b.modifiedAt - a.modifiedAt;
        if (keepStrategy === 'oldest') return a.modifiedAt - b.modifiedAt;
        return a.path.length - b.path.length;
      });
      // Keep sorted[0], select the rest for cleanup
      for (let i = 1; i < sorted.length; i++) {
        next.add(sorted[i].path);
      }
    }
    setSelectedDupPaths(next);
  };

  const deleteSelection = useMemo(() => {
    if (subTab === 'duplicates') {
      if (!result) return { paths: [] as string[], bytes: 0 };
      const paths: string[] = [];
      let bytes = 0;
      for (const g of result.groups) {
        for (const f of g.files) {
          if (selectedDupPaths.has(f.path)) {
            paths.push(f.path);
            bytes += f.size;
          }
        }
      }
      return { paths, bytes };
    } else {
      return {
        paths: Array.from(selectedEmptyDirs),
        bytes: 0,
      };
    }
  }, [subTab, result, selectedDupPaths, selectedEmptyDirs]);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      const execRes = await window.tidyApi.executeCleanup(
        deleteSelection.paths,
        deleteMode
      );
      setConfirmOpen(false);
      const summary = `已完成清理：共处理 ${execRes.deletedCount} 项，释放 ${formatBytes(execRes.freedBytes)}`;
      setFeedback(summary);
      toast.success(summary);
      onCleaned();
      if (targetPath) {
        await runScan(targetPath);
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
        subtitle="拖入任意文件夹或文件，立即开始重复文件与空目录查重"
      />

      {/* Top Command Card */}
      <div className="card stack-sm" style={{ padding: '16px 18px' }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 260px' }}>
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
                  void runScan(targetPath);
                }
              }}
              placeholder="选择要查重的文件夹（建议从 Downloads / Documents / Pictures 开始）"
            />
          </div>
          <select
            className="select"
            style={{ width: 152, height: 38 }}
            value={minSizeBytes}
            aria-label="最小文件体积阈值"
            onChange={(e) => setMinSizeBytes(Number(e.target.value))}
          >
            <option value={1024}>最小体积 ≥ 1 KB</option>
            <option value={100 * 1024}>最小体积 ≥ 100 KB</option>
            <option value={1024 * 1024}>最小体积 ≥ 1 MB</option>
            <option value={10 * 1024 * 1024}>最小体积 ≥ 10 MB</option>
          </select>
          <button
            type="button"
            className="btn"
            style={{ height: 38 }}
            onClick={handleBrowse}
            disabled={scanning}
          >
            <FolderSearch size={15} aria-hidden="true" />
            浏览目录
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 38 }}
            disabled={!targetPath || scanning}
            onClick={() => runScan(targetPath)}
          >
            <RefreshCw size={15} className={scanning ? 'spin' : ''} aria-hidden="true" />
            {scanning ? '哈希比对中...' : '开始查重'}
          </button>
        </div>

        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8, paddingTop: 2 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              快捷目录：
            </span>
            {quickDirs
              .filter((d) => d.exists && d.id !== 'apps')
              .map((dir) => (
                <button
                  key={dir.id}
                  type="button"
                  className={`btn btn-sm ${targetPath === dir.path ? 'btn-primary' : ''}`}
                  disabled={scanning}
                  onClick={() => runScan(dir.path)}
                >
                  {dir.label}
                </button>
              ))}
          </div>
          <span className="row muted" style={{ fontSize: 11.5, gap: 5 }}>
            <UploadCloud size={13} aria-hidden="true" />
            支持拖入任意目录查重
          </span>
        </div>
      </div>

      {feedback && (
        <div className="banner banner-success">
          <div className="row" style={{ gap: 8 }}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setFeedback(null)}
          >
            关闭
          </button>
        </div>
      )}

      {!result && !scanning && (
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <div
            aria-hidden="true"
            style={{
              width: 60,
              height: 60,
              borderRadius: 16,
              background: 'var(--warning-soft)',
              color: 'var(--warning)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 4,
            }}
          >
            <Copy size={28} />
          </div>
          <div style={{ fontWeight: 700, fontSize: 16.5, color: 'var(--text-primary)' }}>
            三级哈希极速查重 & 空目录扫描
          </div>
          <div style={{ maxWidth: 490, fontSize: 13, lineHeight: 1.6 }}>
            先按文件大小初筛 → 再对比头尾 8KB 部分哈希 → 最后对候选集进行全量 SHA-256 校验，100% 精准识别完全一致的重复副本，并找出所有空文件夹。
          </div>
        </div>
      )}

      {scanning && (
        <div className="card empty-state" style={{ padding: '56px 24px' }}>
          <RefreshCw size={28} className="spin" color="var(--accent)" aria-hidden="true" />
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            正在执行三级 SHA-256 哈希比对与空目录检测...
          </div>
        </div>
      )}

      {result && !scanning && (
        <>
          {/* Hero Summary KPI Strip */}
          <div className="grid-3">
            <div className="card row" style={{ padding: '14px 18px', gap: 14 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Copy size={20} />
              </div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                <div className="muted" style={{ fontSize: 12 }}>
                  重复文件组
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.2 }}>
                  {result.totalGroups}{' '}
                  <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                    组 · 已扫 {result.scannedFiles.toLocaleString()} 文件
                  </span>
                </div>
              </div>
            </div>

            <div className="card row" style={{ padding: '14px 18px', gap: 14 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <HardDrive size={20} />
              </div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                <div className="muted" style={{ fontSize: 12 }}>
                  冗余可释放空间
                </div>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 800,
                    lineHeight: 1.2,
                    color: 'var(--accent)',
                  }}
                >
                  {formatBytes(result.totalWastedBytes)}
                </div>
              </div>
            </div>

            <div className="card row" style={{ padding: '14px 18px', gap: 14 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: 'var(--success-soft)',
                  color: 'var(--success)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <FolderMinus size={20} />
              </div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                <div className="muted" style={{ fontSize: 12 }}>
                  空文件夹
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.2 }}>
                  {result.emptyFolders.length}{' '}
                  <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                    个 · 耗时 {formatDurationMs(result.durationMs)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Sub-Tabs & Quick Keep Action Bar */}
          <div
            className="card row-between"
            style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 12 }}
          >
            <div className="pill-tabs" style={{ fontVariantNumeric: 'tabular-nums' }}>
              <button
                type="button"
                className={`pill-tab ${subTab === 'duplicates' ? 'active' : ''}`}
                onClick={() => setSubTab('duplicates')}
              >
                重复文件 ({result.totalGroups} 组)
              </button>
              <button
                type="button"
                className={`pill-tab ${subTab === 'empty' ? 'active' : ''}`}
                onClick={() => setSubTab('empty')}
              >
                空文件夹 ({result.emptyFolders.length})
              </button>
            </div>

            <div className="row-wrap" style={{ gap: 8 }}>
              {subTab === 'duplicates' && result.groups.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => smartSelect('newest')}
                  >
                    <Wand2 size={13} aria-hidden="true" />
                    智能保留最新副本
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => smartSelect('shortest')}
                  >
                    保留路径最短
                  </button>
                  {selectedDupPaths.size > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setSelectedDupPaths(new Set())}
                    >
                      清空勾选
                    </button>
                  )}
                </>
              )}

              {subTab === 'empty' && result.emptyFolders.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (selectedEmptyDirs.size === result.emptyFolders.length) {
                      setSelectedEmptyDirs(new Set());
                    } else {
                      setSelectedEmptyDirs(new Set(result.emptyFolders));
                    }
                  }}
                >
                  {selectedEmptyDirs.size === result.emptyFolders.length
                    ? '取消全选'
                    : '全选空目录'}
                </button>
              )}

              <button
                type="button"
                className={`btn btn-sm ${
                  deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'
                }`}
                disabled={deleteSelection.paths.length === 0}
                onClick={() => setConfirmOpen(true)}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                <Trash2 size={14} aria-hidden="true" />
                清理所选 ({deleteSelection.paths.length} 项
                {deleteSelection.bytes > 0 ? ` · ${formatBytes(deleteSelection.bytes)}` : ''})
              </button>
            </div>
          </div>

          {subTab === 'duplicates' && (
            <div className="stack-sm">
              {result.groups.length === 0 ? (
                <div className="card empty-state" style={{ padding: '48px 24px' }}>
                  <CheckCircle2 size={34} color="var(--success)" aria-hidden="true" />
                  <div style={{ fontWeight: 650, color: 'var(--text-primary)' }}>
                    太棒了！该目录下未发现重复文件
                  </div>
                </div>
              ) : (
                result.groups.map((group, idx) => {
                  const anyCheckedInGroup = group.files.some((f) => selectedDupPaths.has(f.path));
                  // Recommend keeping the newest copy when nothing in the group is manually checked
                  const newestPath = [...group.files].sort(
                    (a, b) => b.modifiedAt - a.modifiedAt
                  )[0]?.path;

                  return (
                    <div
                      key={group.hash}
                      className="card"
                      style={{ padding: 0, overflow: 'hidden' }}
                    >
                      <div
                        className="row-between"
                        style={{
                          padding: '10px 16px',
                          background: 'var(--bg-subtle)',
                          borderBottom: '1px solid var(--border)',
                          fontSize: 12.5,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <div className="row" style={{ gap: 8 }}>
                          <strong>重复组 #{idx + 1}</strong>
                          <span className="badge badge-moderate">
                            {group.files.length} 个相同副本
                          </span>
                          <span className="muted">单文件 {formatBytes(group.size)}</span>
                        </div>
                        <span style={{ color: 'var(--warning)', fontWeight: 650 }}>
                          可释放 {formatBytes(group.wastedBytes)}
                        </span>
                      </div>

                      <table className="list-table">
                        <tbody>
                          {group.files.map((file) => {
                            const checked = selectedDupPaths.has(file.path);
                            const isKept = anyCheckedInGroup
                              ? !checked
                              : file.path === newestPath;

                            return (
                              <tr
                                key={file.path}
                                style={{
                                  background: checked
                                    ? 'var(--danger-soft)'
                                    : isKept
                                    ? 'var(--success-soft)'
                                    : undefined,
                                }}
                              >
                                <td style={{ width: 36 }}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    aria-label={`勾选清理 ${file.path}`}
                                    onChange={() => {
                                      const next = new Set(selectedDupPaths);
                                      if (next.has(file.path)) next.delete(file.path);
                                      else next.add(file.path);
                                      setSelectedDupPaths(next);
                                    }}
                                  />
                                </td>
                                <td
                                  style={{ maxWidth: 440, cursor: 'pointer' }}
                                  onClick={() =>
                                    setPreviewState({
                                      paths: group.files.map((f) => f.path),
                                      index: group.files.findIndex((f) => f.path === file.path),
                                    })
                                  }
                                >
                                  <div className="row" style={{ gap: 10 }}>
                                    <FileThumbnail
                                      path={file.path}
                                      name={file.name}
                                      isDirectory={false}
                                      category="other"
                                      variant="list"
                                    />
                                    <div style={{ minWidth: 0 }}>
                                      <div className="row" style={{ gap: 6 }}>
                                        <span className="truncate" style={{ fontWeight: 600 }}>
                                          {file.name}
                                        </span>
                                        {checked ? (
                                          <span className="badge badge-caution">待清理</span>
                                        ) : isKept ? (
                                          <span className="badge badge-safe">
                                            <ShieldCheck size={11} aria-hidden="true" />
                                            保留
                                          </span>
                                        ) : (
                                          <span className="badge badge-neutral">冗余副本</span>
                                        )}
                                      </div>
                                      <div className="mono muted truncate" title={file.path}>
                                        {file.path}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td
                                  className="muted"
                                  style={{
                                    width: 148,
                                    fontSize: 12,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {formatDateTime(file.modifiedAt)}
                                </td>
                                <td style={{ width: 82, textAlign: 'right' }}>
                                  <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-icon"
                                      aria-label={`预览 ${file.name}`}
                                      title="快速预览"
                                      onClick={() =>
                                        setPreviewState({
                                          paths: group.files.map((f) => f.path),
                                          index: group.files.findIndex((f) => f.path === file.path),
                                        })
                                      }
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
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {subTab === 'empty' && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {result.emptyFolders.length === 0 ? (
                <div className="empty-state" style={{ padding: '48px 24px' }}>
                  <FolderMinus size={32} color="var(--success)" aria-hidden="true" />
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    当前目录下未发现空文件夹
                  </div>
                </div>
              ) : (
                <table className="list-table">
                  <thead>
                    <tr>
                      <th style={{ width: 38 }} />
                      <th>空文件夹路径</th>
                      <th style={{ width: 54 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {result.emptyFolders.map((dirPath) => (
                      <tr key={dirPath}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择空文件夹 ${dirPath}`}
                            checked={selectedEmptyDirs.has(dirPath)}
                            onChange={() => {
                              const next = new Set(selectedEmptyDirs);
                              if (next.has(dirPath)) next.delete(dirPath);
                              else next.add(dirPath);
                              setSelectedEmptyDirs(next);
                            }}
                          />
                        </td>
                        <td className="mono">{dirPath}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`定位 ${dirPath}`}
                            title="在文件夹中显示"
                            onClick={() => window.tidyApi.showItemInFolder(dirPath)}
                          >
                            <FolderOpen size={14} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
      />

      <ConfirmDeleteModal
        open={confirmOpen}
        mode={deleteMode}
        itemCount={deleteSelection.paths.length}
        totalBytes={deleteSelection.bytes}
        samplePaths={deleteSelection.paths}
        busy={deleting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
