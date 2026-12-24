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
        background: 'rgba(9, 13, 20, 0.72)',
      }}
    >
      <div
        className="modal-panel stack-md"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 480,
          padding: 22,
          borderRadius: 14,
          border: `1px solid ${isPermanent ? 'var(--danger)' : 'var(--border-strong)'}`,
          boxShadow: 'var(--shadow-md)',
        }}
      >
        {/* Header */}
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <div
              aria-hidden="true"
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                background: isPermanent ? 'var(--danger-soft)' : 'var(--accent-soft)',
                color: isPermanent ? 'var(--danger)' : 'var(--accent)',
              }}
            >
              {isPermanent ? <AlertTriangle size={20} /> : <Trash2 size={19} />}
            </div>
            <div>
              <h3
                id="confirm-delete-title"
                style={{
                  fontWeight: 700,
                  fontSize: 15.5,
                  letterSpacing: '-0.015em',
                  color: 'var(--text-primary)',
                  margin: 0,
                }}
              >
                {isPermanent ? '确认彻底删除' : '确认移入废纸篓'}
              </h3>
              <div
                className="row"
                style={{
                  gap: 6,
                  marginTop: 3,
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>
                  <strong style={{ color: 'var(--text-primary)' }}>{itemCount}</strong> 项
                </span>
                <span>·</span>
                <span>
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

        {/* Short 1-line warning */}
        <div
          className={`banner ${isPermanent ? 'banner-danger' : 'banner-info'}`}
          style={{ padding: '10px 12px', borderRadius: 10, fontSize: 12.5 }}
        >
          <div className="row" style={{ gap: 8 }}>
            {isPermanent ? (
              <AlertTriangle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
            )}
            <span>
              {isPermanent
                ? '文件将被永久删除，无法恢复。'
                : '文件将移入废纸篓，可随时还原。'}
            </span>
          </div>
        </div>

        {/* Affected items preview */}
        {samplePaths.length > 0 && (
          <div
            style={{
              background: 'var(--bg-subtle)',
              borderRadius: 10,
              border: '1px solid var(--border)',
              overflow: 'hidden',
            }}
          >
            <div
              className="row-between"
              style={{
                padding: '7px 12px',
                borderBottom: '1px solid var(--border)',
                fontSize: 11.5,
                color: 'var(--text-muted)',
              }}
            >
              <span className="row" style={{ gap: 5 }}>
                <FileText size={12} aria-hidden="true" />
                待删除路径
              </span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {Math.min(8, samplePaths.length)} / {samplePaths.length}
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
                  … 另外 {samplePaths.length - 8} 项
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
              padding: '9px 12px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
              border: `1px solid ${acknowledged ? 'var(--danger)' : 'var(--border)'}`,
              color: 'var(--text-primary)',
              gap: 8,
            }}
          >
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              style={{ accentColor: 'var(--danger)' }}
            />
            <span>确认永久删除且无法恢复</span>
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
            style={{ minWidth: 84 }}
          >
            取消
          </button>
          <button
            type="button"
            className={`btn ${isPermanent ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={!canConfirm}
            style={{ minWidth: 120 }}
          >
            <Trash2 size={15} aria-hidden="true" />
            {busy
              ? '清理中...'
              : isPermanent
              ? '彻底删除'
              : '移入废纸篓'}
          </button>
        </div>
      </div>
    </div>
  );
};
