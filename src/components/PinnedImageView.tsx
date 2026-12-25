import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, FolderOpen, RotateCcw, Save, X } from 'lucide-react';
import type { PinnedImageData } from '../types/electron';

interface PinnedImageViewProps {
  pinId: string;
}

const OPACITY_STEPS = [1, 0.72, 0.42];

export const PinnedImageView: React.FC<PinnedImageViewProps> = ({ pinId }) => {
  const [data, setData] = useState<PinnedImageData | null>(null);
  const [zoom, setZoom] = useState(1);
  const [opacity, setOpacity] = useState(1);
  const [copied, setCopied] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const zoomRef = useRef(1);
  const opacityRef = useRef(1);
  const wheelBusyRef = useRef(false);

  useEffect(() => {
    let active = true;
    void window.tidyApi.getPinnedImageData(pinId).then((res) => {
      if (active && res) {
        setData(res);
      }
    });
    return () => {
      active = false;
    };
  }, [pinId]);

  const applyZoom = useCallback(
    async (nextZoom: number) => {
      const clamped = Math.min(3, Math.max(0.25, Math.round(nextZoom * 100) / 100));
      zoomRef.current = clamped;
      setZoom(clamped);
      const res = await window.tidyApi.resizePinnedImage(pinId, clamped);
      if (res.ok) {
        zoomRef.current = res.zoom;
        setZoom(res.zoom);
      }
    },
    [pinId]
  );

  const applyOpacity = useCallback(
    async (nextOpacity: number) => {
      const clamped = Math.min(1, Math.max(0.25, Math.round(nextOpacity * 100) / 100));
      opacityRef.current = clamped;
      setOpacity(clamped);
      await window.tidyApi.setPinnedImageOpacity(pinId, clamped);
    },
    [pinId]
  );

  const handleCopy = useCallback(async () => {
    const ok = await window.tidyApi.copyPinnedImage(pinId);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  }, [pinId]);

  const handleSaveAs = useCallback(async () => {
    const res = await window.tidyApi.savePinnedImageAs(pinId);
    if (res.ok && res.filePath) {
      setData((prev) => (prev ? { ...prev, filePath: res.filePath } : prev));
      setSavedToast('已保存');
      setTimeout(() => setSavedToast(null), 1400);
    }
  }, [pinId]);

  const handleClose = useCallback(() => {
    void window.tidyApi.closePinnedImage(pinId);
  }, [pinId]);

  const cycleOpacity = useCallback(() => {
    const cur = opacityRef.current;
    const nextIdx = OPACITY_STEPS.findIndex((step) => step < cur - 0.05);
    const nextVal = nextIdx >= 0 ? OPACITY_STEPS[nextIdx] : OPACITY_STEPS[0];
    void applyOpacity(nextVal);
  }, [applyOpacity]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void handleCopy();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveAs();
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        void applyZoom(zoomRef.current + 0.15);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        void applyZoom(zoomRef.current - 0.15);
      } else if (e.key === '0') {
        e.preventDefault();
        void applyZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyZoom, handleClose, handleCopy, handleSaveAs]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (wheelBusyRef.current) return;
    wheelBusyRef.current = true;
    const direction = e.deltaY < 0 ? 1 : -1;
    if (e.altKey) {
      void applyOpacity(opacityRef.current + direction * 0.1).finally(() => {
        wheelBusyRef.current = false;
      });
    } else {
      void applyZoom(zoomRef.current + direction * 0.1).finally(() => {
        wheelBusyRef.current = false;
      });
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    void window.tidyApi.showPinnedContextMenu(pinId);
  };

  if (!data) {
    return <div className="pin-stage pin-stage-loading" />;
  }

  return (
    <div
      className="pin-stage"
      onWheel={handleWheel}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleClose}
      title="拖动移动 · 滚轮缩放 · Alt+滚轮调透明 · 双击/Esc关闭"
    >
      <img
        src={data.dataUrl}
        alt="悬浮截图"
        className="pin-image"
        draggable={false}
      />

      <div className="pin-meta-pill no-drag">
        <span>{Math.round(zoom * 100)}%</span>
        {opacity < 0.99 && <span>· {Math.round(opacity * 100)}%</span>}
      </div>

      <div className="pin-toolbar no-drag" onDoubleClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="pin-tool-btn"
          title="复制图片 (⌘C)"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>

        <button
          type="button"
          className="pin-tool-btn"
          title={savedToast || '另存为 PNG (⌘S)'}
          onClick={() => void handleSaveAs()}
        >
          {savedToast ? <Check size={13} /> : <Save size={13} />}
        </button>

        {data.filePath && (
          <button
            type="button"
            className="pin-tool-btn"
            title="定位原文件"
            onClick={() => data.filePath && void window.tidyApi.showItemInFolder(data.filePath)}
          >
            <FolderOpen size={13} />
          </button>
        )}

        <button
          type="button"
          className="pin-tool-btn"
          title="还原 1:1 比例 (0)"
          onClick={() => void applyZoom(1)}
        >
          <RotateCcw size={13} />
        </button>

        <button
          type="button"
          className={`pin-tool-btn ${opacity < 0.99 ? 'active' : ''}`}
          title="切换透明度 (100% / 72% / 42%)"
          onClick={cycleOpacity}
        >
          <Eye size={13} />
        </button>

        <button
          type="button"
          className="pin-tool-btn pin-tool-close"
          title="关闭贴图 (Esc / 双击)"
          onClick={handleClose}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
};
