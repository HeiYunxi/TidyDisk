import React, { useState, useEffect } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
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

  useEffect(() => {
    if (open) setAcknowledged(false);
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
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal-panel stack-md" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div className="row">
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isPermanent ? 'var(--danger-soft)' : 'var(--accent-soft)',
                color: isPermanent ? 'var(--danger)' : 'var(--accent)',
              }}
            >
              {isPermanent ? <AlertTriangle size={20} /> : <Trash2 size={20} />}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {isPermanent ? '二次确认：彻底删除文件' : '确认移入系统废纸篓'}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                共 {itemCount} 项，预计释放 {formatBytes(totalBytes)}
              </div>
            </div>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div className={`banner ${isPermanent ? 'banner-danger' : 'banner-info'}`}>
          <span>
            {isPermanent
              ? '当前处于“彻底删除”模式，文件将被直接从磁盘移除且无法从废纸篓/回收站恢复。'
              : '安全模式：文件将被移入系统废纸篓 / 回收站，如误操作可随时手动还原。'}
          </span>
        </div>

        {samplePaths.length > 0 && (
          <div
            style={{
              background: 'var(--bg-subtle)',
              borderRadius: 10,
              padding: '10px 12px',
              maxHeight: 150,
              overflowY: 'auto',
              border: '1px solid var(--border)',
            }}
          >
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
              待处理路径预览（最多显示前 8 项）：
            </div>
            {samplePaths.slice(0, 8).map((p) => (
              <div key={p} className="mono truncate" style={{ fontSize: 11.5, padding: '2px 0' }}>
                {p}
              </div>
            ))}
            {samplePaths.length > 8 && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                … 还有 {samplePaths.length - 8} 项
              </div>
            )}
          </div>
        )}

        {isPermanent && (
          <label
            className="row"
            style={{
              cursor: 'pointer',
              fontSize: 13,
              padding: '8px 10px',
              borderRadius: 8,
              background: 'var(--bg-subtle)',
            }}
          >
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            <span>我已核对待删除项目，确认彻底删除且不可恢复</span>
          </label>
        )}

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button
            className={`btn ${isPermanent ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={!canConfirm}
          >
            <Trash2 size={15} />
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
