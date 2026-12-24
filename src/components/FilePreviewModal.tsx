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

const LIGHTBOX_BTN_STYLE: React.CSSProperties = {
  background: 'rgba(255, 255, 255, 0.09)',
  borderColor: 'rgba(255, 255, 255, 0.14)',
  color: '#f8fafc',
};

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
  const fileName = info?.name || targetPath.split(/[\\/]/).pop() || targetPath;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`文件预览：${fileName}`}
      onClick={onClose}
      style={{
        padding: 20,
        background: 'rgba(7, 10, 18, 0.84)',
        backdropFilter: 'blur(14px)',
      }}
    >
      <div
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 1020,
          width: '94vw',
          height: '86vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          borderRadius: 18,
          background: '#0b101c',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.65)',
        }}
      >
        {/* Floating Frosted Cinema Header Bar */}
        <div
          className="row-between"
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
            background: 'rgba(15, 22, 38, 0.82)',
            backdropFilter: 'blur(14px)',
            flexShrink: 0,
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="row" style={{ gap: 8 }}>
              <strong
                className="truncate"
                style={{ fontSize: 14.5, color: '#f8fafc', letterSpacing: '-0.01em' }}
              >
                {fileName}
              </strong>
              {info?.extension && (
                <span
                  className="badge"
                  style={{
                    background: 'rgba(99, 102, 241, 0.25)',
                    color: '#c7d2fe',
                    border: '1px solid rgba(129, 140, 248, 0.35)',
                  }}
                >
                  {info.extension.toUpperCase()}
                </span>
              )}
              {info?.convertedFrom && (
                <span
                  className="badge"
                  style={{
                    background: 'rgba(255, 255, 255, 0.1)',
                    color: '#cbd5e1',
                  }}
                >
                  已自动转码预览
                </span>
              )}
              {paths.length > 1 && (
                <span
                  className="badge"
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    color: '#94a3b8',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {currentIndex + 1} / {paths.length}
                </span>
              )}
            </div>
            <div
              className="mono truncate"
              style={{
                fontSize: 11.5,
                marginTop: 3,
                color: '#94a3b8',
                fontVariantNumeric: 'tabular-nums',
              }}
              title={info?.path || targetPath}
            >
              {info
                ? `${formatBytes(info.size)} · ${
                    info.modifiedAt ? formatDateTime(info.modifiedAt) : ''
                  } · ${info.path}`
                : targetPath}
            </div>
          </div>

          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            {info?.kind === 'image' && (
              <button
                type="button"
                className="btn btn-sm"
                style={LIGHTBOX_BTN_STYLE}
                title={zoomed ? '适应窗口' : '查看原图比例'}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? (
                  <Minimize2 size={14} aria-hidden="true" />
                ) : (
                  <Maximize2 size={14} aria-hidden="true" />
                )}
                {zoomed ? '适应' : '原图'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              style={LIGHTBOX_BTN_STYLE}
              title="复制完整文件路径"
              onClick={() => void handleCopyPath()}
            >
              <Copy size={14} aria-hidden="true" />
              复制路径
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={LIGHTBOX_BTN_STYLE}
              title="在访达 / 资源管理器中显示"
              onClick={() => void window.tidyApi.showItemInFolder(targetPath)}
            >
              <FolderOpen size={14} aria-hidden="true" />
              定位
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={LIGHTBOX_BTN_STYLE}
              title="使用系统默认应用打开"
              onClick={() => void window.tidyApi.openPath(targetPath)}
            >
              <ExternalLink size={14} aria-hidden="true" />
              打开
            </button>
            {onRequestDelete && info && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                title={deleteMode === 'permanent' ? '彻底删除' : '移入废纸篓'}
                onClick={() => {
                  onClose();
                  onRequestDelete(info.path, info.size);
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                {deleteMode === 'permanent' ? '删除' : '废纸篓'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-icon"
              style={{
                ...LIGHTBOX_BTN_STYLE,
                borderRadius: '50%',
                width: 30,
                height: 30,
              }}
              aria-label="关闭预览"
              title="关闭 (Esc)"
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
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
              info?.kind === 'text'
                ? 'var(--bg-app)'
                : 'radial-gradient(circle at 50% 45%, #131c31 0%, #070b14 100%)',
          }}
        >
          {/* Prev / Next Arrows anchored inside the modal stage */}
          {hasPrev && (
            <button
              type="button"
              className="btn btn-icon"
              aria-label="上一个文件"
              title="上一个 (←)"
              onClick={() => onChangeIndex(currentIndex - 1)}
              style={{
                position: 'absolute',
                left: 16,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 42,
                height: 42,
                borderRadius: '50%',
                background: 'rgba(15, 23, 42, 0.64)',
                backdropFilter: 'blur(10px)',
                color: '#f8fafc',
                border: '1px solid rgba(255, 255, 255, 0.18)',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
                zIndex: 10,
              }}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
          )}
          {hasNext && (
            <button
              type="button"
              className="btn btn-icon"
              aria-label="下一个文件"
              title="下一个 (→)"
              onClick={() => onChangeIndex(currentIndex + 1)}
              style={{
                position: 'absolute',
                right: 16,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 42,
                height: 42,
                borderRadius: '50%',
                background: 'rgba(15, 23, 42, 0.64)',
                backdropFilter: 'blur(10px)',
                color: '#f8fafc',
                border: '1px solid rgba(255, 255, 255, 0.18)',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
                zIndex: 10,
              }}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          )}

          <div
            style={{
              flex: 1,
              overflow: 'auto',
              display: 'flex',
              alignItems: zoomed ? 'flex-start' : 'center',
              justifyContent: zoomed ? 'flex-start' : 'center',
              padding: info?.kind === 'pdf' ? 0 : 22,
            }}
          >
            {loading && (
              <div style={{ color: '#cbd5e1', textAlign: 'center' }} className="stack-sm">
                <RefreshCw size={28} className="spin" style={{ margin: '0 auto' }} aria-hidden="true" />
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
                  borderRadius: 8,
                  cursor: zoomed ? 'zoom-out' : 'zoom-in',
                  boxShadow: '0 18px 48px rgba(0, 0, 0, 0.55)',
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
                  borderRadius: 10,
                  background: '#000',
                  outline: 'none',
                  boxShadow: '0 18px 48px rgba(0, 0, 0, 0.55)',
                }}
              />
            )}

            {!loading && info?.kind === 'audio' && info.mediaUrl && !mediaError && (
              <div
                className="stack-md"
                style={{
                  width: 440,
                  maxWidth: '100%',
                  alignItems: 'center',
                  textAlign: 'center',
                  padding: 32,
                  borderRadius: 18,
                  background: 'rgba(20, 29, 48, 0.85)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  boxShadow: '0 18px 48px rgba(0, 0, 0, 0.45)',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: '50%',
                    background: 'rgba(99, 102, 241, 0.2)',
                    color: '#a5b4fc',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 0 0 8px rgba(99, 102, 241, 0.09)',
                  }}
                >
                  <Music size={30} />
                </div>
                <div style={{ fontWeight: 650, wordBreak: 'break-all', color: '#f8fafc', fontSize: 15 }}>
                  {info.name}
                </div>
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
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  overflow: 'auto',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: '16px 20px',
                }}
              >
                {info.truncated && (
                  <div className="banner banner-info" style={{ marginBottom: 12 }}>
                    <span>文件较大，当前仅预览前 64 KB 内容，可点击右上角“打开”查看全文。</span>
                  </div>
                )}
                <pre
                  className="mono"
                  style={{
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontSize: 12.5,
                    lineHeight: 1.65,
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
                className="stack-sm"
                style={{
                  maxWidth: 420,
                  textAlign: 'center',
                  alignItems: 'center',
                  padding: 32,
                  borderRadius: 16,
                  background: 'rgba(20, 29, 48, 0.85)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  color: '#f8fafc',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: '50%',
                    background: 'rgba(255, 255, 255, 0.08)',
                    color: '#94a3b8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <FileText size={26} />
                </div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>暂不支持内置预览此格式</div>
                <div style={{ fontSize: 12.5, color: '#94a3b8', lineHeight: 1.55 }}>
                  {mediaError
                    ? '内置播放器无法解码该媒体编码（如部分 HEVC/ProRes 视频），建议使用系统默认播放器直接打开。'
                    : info?.error || '你可以使用系统默认应用打开查看该文件。'}
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: 8 }}
                  onClick={() => void window.tidyApi.openPath(targetPath)}
                >
                  <ExternalLink size={14} aria-hidden="true" />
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
