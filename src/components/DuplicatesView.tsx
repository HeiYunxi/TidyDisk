import React, { useCallback, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  FolderMinus,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Trash2,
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
      {/* Picker Bar */}
      <div className="card stack-sm">
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input
            className="input mono"
            style={{ flex: 1, minWidth: 240 }}
            value={targetPath}
            onChange={(e) => setTargetPath(e.target.value)}
            placeholder="选择要查重的文件夹（建议从 Downloads / Documents / Pictures 开始）"
          />
          <select
            className="select"
            style={{ width: 150 }}
            value={minSizeBytes}
            onChange={(e) => setMinSizeBytes(Number(e.target.value))}
          >
            <option value={1024}>最小体积 ≥ 1 KB</option>
            <option value={100 * 1024}>最小体积 ≥ 100 KB</option>
            <option value={1024 * 1024}>最小体积 ≥ 1 MB</option>
            <option value={10 * 1024 * 1024}>最小体积 ≥ 10 MB</option>
          </select>
          <button className="btn" onClick={handleBrowse} disabled={scanning}>
            <FolderSearch size={15} />
            浏览目录
          </button>
          <button
            className="btn btn-primary"
            disabled={!targetPath || scanning}
            onClick={() => runScan(targetPath)}
          >
            <RefreshCw size={15} className={scanning ? 'spin' : ''} />
            {scanning ? '哈希比对中...' : '开始查重'}
          </button>
        </div>

        <div className="row-wrap">
          <span className="muted" style={{ fontSize: 12 }}>
            快捷目录：
          </span>
          {quickDirs
            .filter((d) => d.exists && d.id !== 'apps')
            .map((dir) => (
              <button
                key={dir.id}
                className={`btn btn-sm ${targetPath === dir.path ? 'btn-primary' : ''}`}
                disabled={scanning}
                onClick={() => runScan(dir.path)}
              >
                {dir.label}
              </button>
            ))}
        </div>
      </div>

      {feedback && (
        <div className="banner banner-success">
          <div className="row">
            <CheckCircle2 size={16} />
            <span>{feedback}</span>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={() => setFeedback(null)}>
            关闭
          </button>
        </div>
      )}

      {!result && !scanning && (
        <div className="card empty-state">
          <Copy size={34} color="#f59e0b" />
          <div style={{ fontWeight: 650, fontSize: 16, color: 'var(--text-primary)' }}>
            三级哈希极速查重 & 空目录扫描
          </div>
          <div style={{ maxWidth: 480, fontSize: 13 }}>
            借鉴 Czkawka 算法：先按文件大小初筛 → 再对比头尾 8KB 部分哈希 → 最后对候选集进行全量
            SHA-256 校验，100% 精准识别完全一致的重复副本，同时找出所有空文件夹。
          </div>
        </div>
      )}

      {scanning && (
        <div className="card empty-state">
          <RefreshCw size={28} className="spin" color="var(--accent)" />
          <div>正在执行三级 SHA-256 哈希比对与空目录检测...</div>
        </div>
      )}

      {result && !scanning && (
        <>
          <div className="card row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div className="pill-tabs">
              <button
                className={`pill-tab ${subTab === 'duplicates' ? 'active' : ''}`}
                onClick={() => setSubTab('duplicates')}
              >
                重复文件 ({result.totalGroups} 组 / 可省 {formatBytes(result.totalWastedBytes)})
              </button>
              <button
                className={`pill-tab ${subTab === 'empty' ? 'active' : ''}`}
                onClick={() => setSubTab('empty')}
              >
                空文件夹 ({result.emptyFolders.length})
              </button>
            </div>

            <div className="row-wrap">
              <span className="muted" style={{ fontSize: 12 }}>
                已扫 {result.scannedFiles.toLocaleString()} 文件 ·{' '}
                {formatDurationMs(result.durationMs)}
              </span>

              {subTab === 'duplicates' && result.groups.length > 0 && (
                <>
                  <button className="btn btn-sm" onClick={() => smartSelect('newest')}>
                    <Wand2 size={13} />
                    保留最新
                  </button>
                  <button className="btn btn-sm" onClick={() => smartSelect('shortest')}>
                    保留路径最短
                  </button>
                </>
              )}

              {subTab === 'empty' && result.emptyFolders.length > 0 && (
                <button
                  className="btn btn-sm"
                  onClick={() => setSelectedEmptyDirs(new Set(result.emptyFolders))}
                >
                  全选空目录
                </button>
              )}

              <button
                className={`btn btn-sm ${
                  deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'
                }`}
                disabled={deleteSelection.paths.length === 0}
                onClick={() => setConfirmOpen(true)}
              >
                <Trash2 size={14} />
                清理所选 ({deleteSelection.paths.length} 项
                {deleteSelection.bytes > 0 ? ` · ${formatBytes(deleteSelection.bytes)}` : ''})
              </button>
            </div>
          </div>

          {subTab === 'duplicates' && (
            <div className="stack-sm">
              {result.groups.length === 0 ? (
                <div className="card empty-state">
                  <CheckCircle2 size={32} color="var(--success)" />
                  <div style={{ fontWeight: 600 }}>太棒了！该目录下未发现重复文件</div>
                </div>
              ) : (
                result.groups.map((group, idx) => (
                  <div key={group.hash} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div
                      className="row-between"
                      style={{
                        padding: '10px 16px',
                        background: 'var(--bg-subtle)',
                        borderBottom: '1px solid var(--border)',
                        fontSize: 12.5,
                      }}
                    >
                      <div className="row">
                        <strong>重复组 #{idx + 1}</strong>
                        <span className="badge badge-moderate">{group.files.length} 个相同副本</span>
                        <span className="muted">单文件 {formatBytes(group.size)}</span>
                      </div>
                      <span style={{ color: 'var(--warning)', fontWeight: 600 }}>
                        可释放 {formatBytes(group.wastedBytes)}
                      </span>
                    </div>

                    <table className="list-table">
                      <tbody>
                        {group.files.map((file) => {
                          const checked = selectedDupPaths.has(file.path);
                          return (
                            <tr key={file.path}>
                              <td style={{ width: 34 }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = new Set(selectedDupPaths);
                                    if (next.has(file.path)) next.delete(file.path);
                                    else next.add(file.path);
                                    setSelectedDupPaths(next);
                                  }}
                                />
                              </td>
                              <td
                                style={{ maxWidth: 460, cursor: 'pointer' }}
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
                                    <div className="truncate" style={{ fontWeight: 500 }}>
                                      {file.name}
                                    </div>
                                    <div className="mono muted truncate">{file.path}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="muted" style={{ width: 145, fontSize: 12 }}>
                                {formatDateTime(file.modifiedAt)}
                              </td>
                              <td style={{ width: 78, textAlign: 'right' }}>
                                <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                                  <button
                                    className="btn btn-ghost btn-icon"
                                    title="快速预览"
                                    onClick={() =>
                                      setPreviewState({
                                        paths: group.files.map((f) => f.path),
                                        index: group.files.findIndex((f) => f.path === file.path),
                                      })
                                    }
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
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'empty' && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {result.emptyFolders.length === 0 ? (
                <div className="empty-state">
                  <FolderMinus size={30} color="var(--success)" />
                  <div>当前目录下未发现空文件夹</div>
                </div>
              ) : (
                <table className="list-table">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }} />
                      <th>空文件夹路径</th>
                      <th style={{ width: 52 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {result.emptyFolders.map((dirPath) => (
                      <tr key={dirPath}>
                        <td>
                          <input
                            type="checkbox"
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
                            className="btn btn-ghost btn-icon"
                            title="在文件夹中显示"
                            onClick={() => window.tidyApi.showItemInFolder(dirPath)}
                          >
                            <FolderOpen size={14} />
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
