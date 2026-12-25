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
  Pin,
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
        background: 'rgba(9, 13, 20, 0.88)',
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
          borderRadius: 14,
          background: '#0d1117',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45)',
        }}
      >
        {/* Flat Dark Header Bar */}
        <div
          className="row-between"
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: '#131a23',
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
                    background: 'rgba(14, 165, 233, 0.24)',
                    color: '#bae6fd',
                    border: '1px solid rgba(56, 189, 248, 0.38)',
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
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={LIGHTBOX_BTN_STYLE}
                  title="悬浮贴图到屏幕最前端"
                  onClick={async () => {
                    const res = await window.tidyApi.pinImageFromFile(info.path);
                    if (res.ok) {
                      toast.success('已悬浮贴图到屏幕');
                    } else {
                      toast.error(res.message || '悬浮贴图失败');
                    }
                  }}
                >
                  <Pin size={14} aria-hidden="true" />
                  悬浮贴图
                </button>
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
              </>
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
            background: info?.kind === 'text' ? 'var(--bg-app)' : '#0d1117',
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
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: '#131a23',
                color: '#f8fafc',
                border: '1px solid rgba(255, 255, 255, 0.14)',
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
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: '#131a23',
                color: '#f8fafc',
                border: '1px solid rgba(255, 255, 255, 0.14)',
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
                <div style={{ fontSize: 13 }}>加载中...</div>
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
                }}
              />
            )}

            {!loading && info?.kind === 'audio' && info.mediaUrl && !mediaError && (
              <div
                className="stack-md"
                style={{
                  width: 420,
                  maxWidth: '100%',
                  alignItems: 'center',
                  textAlign: 'center',
                  padding: 28,
                  borderRadius: 14,
                  background: '#131a23',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: '50%',
                    background: 'rgba(14, 165, 233, 0.18)',
                    color: '#7dd3fc',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Music size={28} />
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
                    <span>仅预览前 64 KB，点击「打开」查看全文。</span>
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
                  maxWidth: 380,
                  textAlign: 'center',
                  alignItems: 'center',
                  padding: 28,
                  borderRadius: 14,
                  background: '#131a23',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  color: '#f8fafc',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.08)',
                    color: '#94a3b8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <FileText size={24} />
                </div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>暂不支持预览此格式</div>
                {info?.error && !mediaError && (
                  <div style={{ fontSize: 12.5, color: '#94a3b8' }}>{info.error}</div>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: 6 }}
                  onClick={() => void window.tidyApi.openPath(targetPath)}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  用默认应用打开
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
