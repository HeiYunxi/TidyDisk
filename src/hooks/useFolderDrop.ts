import React, { useCallback, useRef, useState } from 'react';

interface UseFolderDropOptions {
  onDropFolder: (dirPath: string) => void;
  disabled?: boolean;
}

export interface FolderDropBinding {
  isDragging: boolean;
  dropProps: {
    onDragEnter: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
}

function hasFileTransfer(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types || []).includes('Files');
}

export function useFolderDrop({
  onDropFolder,
  disabled = false,
}: UseFolderDropOptions): FolderDropBinding {
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const onDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (disabled || !hasFileTransfer(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDragging(true);
    },
    [disabled]
  );

  const onDragOver = useCallback(
    (e: React.DragEvent) => {
      if (disabled || !hasFileTransfer(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    },
    [disabled]
  );

  const onDragLeave = useCallback(
    (e: React.DragEvent) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    },
    [disabled]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragging(false);
      if (disabled) return;

      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      const firstFile = files[0];
      const rawPath = window.tidyApi?.getPathForFile?.(firstFile) || '';
      if (!rawPath) return;

      void (async () => {
        const resolved =
          (await window.tidyApi?.resolveDirectory?.(rawPath).catch(() => null)) || rawPath;
        if (resolved) {
          onDropFolder(resolved);
        }
      })();
    },
    [disabled, onDropFolder]
  );

  return {
    isDragging,
    dropProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
