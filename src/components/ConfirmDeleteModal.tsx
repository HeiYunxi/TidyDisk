import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, ShieldCheck, Trash2, X } from 'lucide-react';
import type { DeleteMode } from '../types/electron';
import { formatBytes } from '../utils/format';

interface ConfirmDeleteModalProps {
  open: boolean;
  mode: DeleteMode;
  itemCount: number;
  totalBytes: number;
  samplePaths: string[];
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  open,
  mode,
  itemCount,
  totalBytes,
  samplePaths,
  busy,
  onCancel,
  onConfirm,
}) => {
  const [acknowledged, setAcknowledged] = useState(false);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setAcknowledged(false);
      // Auto-focus safe Cancel action when modal opens
      requestAnimationFrame(() => {
        cancelBtnRef.current?.focus();
      });
    }
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const isPermanent = mode === 'permanent';
  const canConfirm = !busy && (!isPermanent || acknowledged);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      onClick={busy ? undefined : onCancel}
      style={{
        background: 'rgba(7, 10, 18, 0.62)',
        backdropFilter: 'blur(8px)',
      }}
    >
      <div
        className="modal-panel stack-md"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 500,
          padding: 24,
          borderRadius: 18,
          border: `1px solid ${isPermanent ? 'var(--danger)' : 'var(--border-strong)'}`,
          boxShadow: 'var(--shadow-md)',
        }}
      >
        {/* Header with soft tinted circular icon badge */}
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div className="row" style={{ gap: 14, alignItems: 'center' }}>
            <div
              aria-hidden="true"
              style={{
                width: 46,
                height: 46,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                background: isPermanent ? 'var(--danger-soft)' : 'var(--accent-soft)',
                color: isPermanent ? 'var(--danger)' : 'var(--accent)',
                boxShadow: isPermanent
                  ? '0 0 0 5px var(--danger-soft)'
                  : '0 0 0 5px var(--accent-soft)',
              }}
            >
              {isPermanent ? <AlertTriangle size={22} /> : <Trash2 size={21} />}
            </div>
            <div>
              <h3
                id="confirm-delete-title"
                style={{
                  fontWeight: 700,
                  fontSize: 16,
                  letterSpacing: '-0.015em',
                  color: 'var(--text-primary)',
                  margin: 0,
                }}
              >
                {isPermanent ? '二次确认：彻底删除文件' : '确认移入系统废纸篓'}
              </h3>
              <div
                className="row"
                style={{
                  gap: 6,
                  marginTop: 4,
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>
                  共 <strong style={{ color: 'var(--text-primary)' }}>{itemCount}</strong> 项
                </span>
                <span>·</span>
                <span>
                  预计释放{' '}
                  <strong style={{ color: isPermanent ? 'var(--danger)' : 'var(--accent)' }}>
                    {formatBytes(totalBytes)}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onCancel}
            disabled={busy}
            aria-label="关闭确认窗口"
            title="关闭 (Esc)"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Mode explanation banner */}
        <div
          className={`banner ${isPermanent ? 'banner-danger' : 'banner-info'}`}
          style={{ padding: '11px 14px', borderRadius: 11, fontSize: 12.5, lineHeight: 1.5 }}
        >
          <div className="row" style={{ gap: 9, alignItems: 'flex-start' }}>
            {isPermanent ? (
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            ) : (
              <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            )}
            <span>
              {isPermanent
                ? '当前处于“彻底删除”模式，文件将被直接从磁盘永久移除且无法从废纸篓 / 回收站恢复。'
                : '安全模式：文件将被移入系统废纸篓 / 回收站，如误操作可随时手动还原。'}
            </span>
          </div>
        </div>

        {/* Scrollable affected items preview box */}
        {samplePaths.length > 0 && (
          <div
            style={{
              background: 'var(--bg-subtle)',
              borderRadius: 12,
              border: '1px solid var(--border)',
              overflow: 'hidden',
            }}
          >
            <div
              className="row-between"
              style={{
                padding: '8px 12px',
                borderBottom: '1px solid var(--border)',
                fontSize: 11.5,
                color: 'var(--text-muted)',
              }}
            >
              <span className="row" style={{ gap: 5 }}>
                <FileText size={12} aria-hidden="true" />
                待处理路径预览
              </span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                显示 {Math.min(8, samplePaths.length)} / {samplePaths.length} 项
              </span>
            </div>
            <div style={{ padding: '8px 12px', maxHeight: 156, overflowY: 'auto' }}>
              {samplePaths.slice(0, 8).map((p) => (
                <div
                  key={p}
                  className="mono truncate"
                  title={p}
                  style={{
                    fontSize: 11.5,
                    padding: '3px 0',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {p}
                </div>
              ))}
              {samplePaths.length > 8 && (
                <div
                  className="muted"
                  style={{
                    fontSize: 11.5,
                    marginTop: 4,
                    paddingTop: 4,
                    borderTop: '1px dashed var(--border)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  … 以及另外 {samplePaths.length - 8} 项文件或目录
                </div>
              )}
            </div>
          </div>
        )}

        {/* Explicit acknowledgment checkbox for permanent delete */}
        {isPermanent && (
          <label
            className="row"
            style={{
              cursor: 'pointer',
              fontSize: 12.5,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
              border: `1px solid ${acknowledged ? 'var(--danger)' : 'var(--border)'}`,
              color: 'var(--text-primary)',
              gap: 9,
              transition: 'border-color 0.15s ease',
            }}
          >
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              style={{ accentColor: 'var(--danger)' }}
            />
            <span>我已核对待删除项目，确认彻底删除且不可恢复</span>
          </label>
        )}

        {/* Action footer */}
        <div
          className="row"
          style={{
            justifyContent: 'flex-end',
            gap: 10,
            paddingTop: 6,
            borderTop: '1px solid var(--border)',
          }}
        >
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn"
            onClick={onCancel}
            disabled={busy}
            style={{ minWidth: 88 }}
          >
            取消
          </button>
          <button
            type="button"
            className={`btn ${isPermanent ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={!canConfirm}
            style={{ minWidth: 132 }}
          >
            <Trash2 size={15} aria-hidden="true" />
            {busy
              ? '正在清理...'
              : isPermanent
              ? '确认彻底删除'
              : '确认移入废纸篓'}
          </button>
        </div>
      </div>
    </div>
  );
};
