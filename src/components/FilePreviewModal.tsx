import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Maximize2,
  Minimize2,
  Music,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { DeleteMode, FilePreviewInfo } from '../types/electron';
import { formatBytes, formatDateTime } from '../utils/format';
import { useToast } from './ToastProvider';

interface FilePreviewModalProps {
  /** Ordered list of previewable file paths for Left/Right keyboard navigation */
  paths: string[];
  currentIndex: number;
  deleteMode?: DeleteMode;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onRequestDelete?: (targetPath: string, size: number) => void;
}

export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  paths,
  currentIndex,
  deleteMode = 'trash',
  onChangeIndex,
  onClose,
  onRequestDelete,
}) => {
  const toast = useToast();
  const isOpen = currentIndex >= 0 && currentIndex < paths.length;
  const targetPath = isOpen ? paths[currentIndex] : '';

  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<FilePreviewInfo | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  const handleCopyPath = async () => {
    if (!targetPath) return;
    try {
      await navigator.clipboard.writeText(targetPath);
      toast.success('已复制文件路径到剪贴板');
    } catch {
      toast.error('复制文件路径失败');
    }
  };

  useEffect(() => {
    if (!isOpen || !targetPath) return;
    let cancelled = false;
    setLoading(true);
    setZoomed(false);
    setMediaError(false);

    void window.tidyApi
      .getFilePreview(targetPath)
      .then((res) => {
        if (!cancelled) setInfo(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, targetPath]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        onChangeIndex(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && currentIndex < paths.length - 1) {
        onChangeIndex(currentIndex + 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, currentIndex, paths.length, onChangeIndex, onClose]);

  if (!isOpen) return null;

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < paths.length - 1;

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ padding: 24 }}>
      <div
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 920,
          width: '92vw',
          height: '84vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        {/* Top Toolbar */}
        <div
          className="row-between"
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--bg-subtle)',
            flexShrink: 0,
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="row" style={{ gap: 8 }}>
              <strong className="truncate" style={{ fontSize: 14.5 }}>
                {info?.name || targetPath.split(/[\\/]/).pop()}
              </strong>
              {info?.extension && (
                <span className="badge badge-info">{info.extension.toUpperCase()}</span>
              )}
              {info?.convertedFrom && (
                <span className="badge badge-neutral">已自动转码预览</span>
              )}
              {paths.length > 1 && (
                <span className="muted" style={{ fontSize: 12 }}>
                  {currentIndex + 1} / {paths.length}
                </span>
              )}
            </div>
            <div className="mono muted truncate" style={{ fontSize: 11.5, marginTop: 2 }}>
              {info
                ? `${formatBytes(info.size)} · ${
                    info.modifiedAt ? formatDateTime(info.modifiedAt) : ''
                  } · ${info.path}`
                : targetPath}
            </div>
          </div>

          <div className="row" style={{ gap: 6, flexShrink: 0, marginLeft: 12 }}>
            {info?.kind === 'image' && (
              <button
                className="btn btn-sm"
                title={zoomed ? '适应窗口' : '查看原图比例'}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                {zoomed ? '适应' : '原图'}
              </button>
            )}
            <button
              className="btn btn-sm"
              title="使用系统默认应用打开"
              onClick={() => void window.tidyApi.openPath(targetPath)}
            >
              <ExternalLink size={14} />
              打开
            </button>
            <button
              className="btn btn-sm"
              title="复制完整文件路径"
              onClick={() => void handleCopyPath()}
            >
              <Copy size={14} />
              复制路径
            </button>
            <button
              className="btn btn-sm"
              title="在访达 / 资源管理器中显示"
              onClick={() => void window.tidyApi.showItemInFolder(targetPath)}
            >
              <FolderOpen size={14} />
              定位
            </button>
            {onRequestDelete && info && (
              <button
                className="btn btn-sm btn-danger"
                title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                onClick={() => {
                  onClose();
                  onRequestDelete(info.path, info.size);
                }}
              >
                <Trash2 size={14} />
                {deleteMode === 'permanent' ? '删除' : '废纸篓'}
              </button>
            )}
            <button className="btn btn-ghost btn-icon" title="关闭 (Esc)" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Preview Stage Container (keeps absolute prev/next arrows pinned inside modal) */}
        <div
          style={{
            flex: 1,
            position: 'relative',
            minHeight: 0,
            display: 'flex',
            background:
              info?.kind === 'text' ? 'var(--bg-app)' : 'rgba(15, 23, 42, 0.92)',
          }}
        >
          {/* Prev / Next Arrows anchored inside the modal stage */}
          {hasPrev && (
            <button
              className="btn btn-icon"
              title="上一个 (←)"
              onClick={() => onChangeIndex(currentIndex - 1)}
              style={{
                position: 'absolute',
                left: 14,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'rgba(15,23,42,0.72)',
                color: '#fff',
                borderColor: 'rgba(255,255,255,0.2)',
                zIndex: 10,
              }}
            >
              <ChevronLeft size={20} />
            </button>
          )}
          {hasNext && (
            <button
              className="btn btn-icon"
              title="下一个 (→)"
              onClick={() => onChangeIndex(currentIndex + 1)}
              style={{
                position: 'absolute',
                right: 14,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'rgba(15,23,42,0.72)',
                color: '#fff',
                borderColor: 'rgba(255,255,255,0.2)',
                zIndex: 10,
              }}
            >
              <ChevronRight size={20} />
            </button>
          )}

          <div
            style={{
              flex: 1,
              overflow: 'auto',
              display: 'flex',
              alignItems: zoomed ? 'flex-start' : 'center',
              justifyContent: zoomed ? 'flex-start' : 'center',
              padding: info?.kind === 'pdf' ? 0 : 18,
            }}
          >

          {loading && (
            <div style={{ color: '#e2e8f0', textAlign: 'center' }} className="stack-sm">
              <RefreshCw size={28} className="spin" style={{ margin: '0 auto' }} />
              <div style={{ fontSize: 13 }}>正在加载预览...</div>
            </div>
          )}

          {!loading && info?.kind === 'image' && info.mediaUrl && !mediaError && (
            <img
              src={info.mediaUrl}
              alt={info.name}
              onError={() => setMediaError(true)}
              onClick={() => setZoomed((z) => !z)}
              style={{
                maxWidth: zoomed ? 'none' : '100%',
                maxHeight: zoomed ? 'none' : '100%',
                objectFit: 'contain',
                borderRadius: 6,
                cursor: zoomed ? 'zoom-out' : 'zoom-in',
                boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
              }}
            />
          )}

          {!loading && info?.kind === 'video' && info.mediaUrl && !mediaError && (
            <video
              key={info.mediaUrl}
              src={info.mediaUrl}
              controls
              autoPlay
              playsInline
              onError={() => setMediaError(true)}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                borderRadius: 8,
                background: '#000',
                outline: 'none',
              }}
            />
          )}

          {!loading && info?.kind === 'audio' && info.mediaUrl && !mediaError && (
            <div
              className="card stack-md"
              style={{ width: 420, alignItems: 'center', textAlign: 'center', padding: 28 }}
            >
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: '50%',
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Music size={30} />
              </div>
              <div style={{ fontWeight: 650, wordBreak: 'break-all' }}>{info.name}</div>
              <audio
                key={info.mediaUrl}
                src={info.mediaUrl}
                controls
                autoPlay
                onError={() => setMediaError(true)}
                style={{ width: '100%' }}
              />
            </div>
          )}

          {!loading && info?.kind === 'pdf' && info.mediaUrl && (
            <iframe
              src={info.mediaUrl}
              title={info.name}
              style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
            />
          )}

          {!loading && info?.kind === 'text' && (
            <div style={{ width: '100%', height: '100%', overflow: 'auto' }}>
              {info.truncated && (
                <div className="banner banner-info" style={{ marginBottom: 10 }}>
                  <span>文件较大，当前仅预览前 64 KB 内容，可点击右上角“打开”查看全文。</span>
                </div>
              )}
              <pre
                className="mono"
                style={{
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                  color: 'var(--text-primary)',
                  margin: 0,
                }}
              >
                {info.textContent || '(空文件)'}
              </pre>
            </div>
          )}

          {!loading && (info?.kind === 'unsupported' || mediaError) && (
            <div
              className="card stack-sm"
              style={{ maxWidth: 420, textAlign: 'center', alignItems: 'center', padding: 28 }}
            >
              <FileText size={34} color="var(--text-muted)" />
              <div style={{ fontWeight: 650 }}>暂不支持内置预览此格式</div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {mediaError
                  ? '内置播放器无法解码该媒体编码（如部分 HEVC/ProRes 视频），建议使用系统默认播放器直接打开。'
                  : info?.error || '你可以使用系统默认应用打开查看该文件。'}
              </div>
              <button
                className="btn btn-primary"
                style={{ marginTop: 6 }}
                onClick={() => void window.tidyApi.openPath(targetPath)}
              >
                <ExternalLink size={14} />
                用系统默认应用打开
              </button>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
