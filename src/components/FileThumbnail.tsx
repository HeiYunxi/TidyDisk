import React, { useEffect, useState } from 'react';
import {
  File,
  FileArchive,
  FileCode,
  FileText,
  Folder,
  Music,
  Play,
} from 'lucide-react';
import type { FileCategory } from '../types/electron';
import { FILE_CATEGORY_COLORS } from '../utils/format';

const THUMB_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.ico',
  '.avif',
  '.heic',
  '.heif',
  '.tiff',
  '.tif',
  '.psd',
]);

const THUMB_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi']);

function getExt(filePath: string, explicitExt?: string): string {
  if (explicitExt) return explicitExt.toLowerCase();
  const idx = filePath.lastIndexOf('.');
  return idx >= 0 ? filePath.slice(idx).toLowerCase() : '';
}

function buildThumbSrc(filePath: string, size: number): string {
  return `tidydisk-media://thumb?path=${encodeURIComponent(filePath)}&size=${size}`;
}

interface FileThumbnailProps {
  path: string;
  name: string;
  isDirectory: boolean;
  category: FileCategory;
  extension?: string;
  variant: 'list' | 'grid';
}

export const FileThumbnail: React.FC<FileThumbnailProps> = ({
  path,
  name,
  isDirectory,
  category,
  extension,
  variant,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [path]);

  const ext = isDirectory ? '' : getExt(path, extension);
  const isImage = !isDirectory && THUMB_IMAGE_EXTS.has(ext);
  const isVideo = !isDirectory && THUMB_VIDEO_EXTS.has(ext);
  const isPdf = !isDirectory && ext === '.pdf';
  const supportsThumb = (isImage || isVideo || isPdf) && !imgFailed;

  const isGrid = variant === 'grid';
  const thumbSize = isGrid ? 360 : 96;

  if (isDirectory) {
    return (
      <div className={isGrid ? 'thumb-grid-box thumb-folder' : 'thumb-list-box thumb-folder'}>
        <Folder size={isGrid ? 42 : 18} color="#3b82f6" fill="rgba(59,130,246,0.18)" />
      </div>
    );
  }

  if (supportsThumb) {
    return (
      <div className={isGrid ? 'thumb-grid-box' : 'thumb-list-box'}>
        <img
          src={buildThumbSrc(path, thumbSize)}
          alt={name}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="thumb-img"
        />
        {isVideo && (
          <div className={isGrid ? 'thumb-play-badge grid' : 'thumb-play-badge list'}>
            <Play size={isGrid ? 16 : 9} fill="#ffffff" color="#ffffff" />
          </div>
        )}
        {isPdf && isGrid && <span className="thumb-ext-tag">PDF</span>}
      </div>
    );
  }

  // Fallback crisp category icon tile
  const accent = FILE_CATEGORY_COLORS[category] || '#94a3b8';
  const iconSize = isGrid ? 34 : 17;

  const renderIcon = () => {
    if (category === 'audio') return <Music size={iconSize} color={accent} />;
    if (category === 'code') return <FileCode size={iconSize} color={accent} />;
    if (category === 'archives') return <FileArchive size={iconSize} color={accent} />;
    if (category === 'documents') return <FileText size={iconSize} color={accent} />;
    if (isVideo) return <Play size={iconSize} color={accent} />;
    return <File size={iconSize} color={accent} />;
  };

  return (
    <div className={isGrid ? 'thumb-grid-box thumb-fallback' : 'thumb-list-box thumb-fallback'}>
      {renderIcon()}
      {isGrid && ext && (
        <span className="thumb-ext-tag">{ext.replace('.', '').toUpperCase().slice(0, 6)}</span>
      )}
    </div>
  );
};
