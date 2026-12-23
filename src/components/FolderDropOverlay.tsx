import React from 'react';
import { FolderDown } from 'lucide-react';

interface FolderDropOverlayProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
}

export const FolderDropOverlay: React.FC<FolderDropOverlayProps> = ({
  visible,
  title = '松开鼠标以载入目录 / 文件所在路径',
  subtitle = '支持从访达 / 资源管理器直接拖入任意文件夹或文件',
}) => {
  if (!visible) return null;

  return (
    <div className="folder-drop-overlay" aria-hidden={!visible}>
      <div className="folder-drop-card">
        <div className="folder-drop-icon">
          <FolderDown size={30} />
        </div>
        <div className="folder-drop-title">{title}</div>
        <div className="folder-drop-sub">{subtitle}</div>
      </div>
    </div>
  );
};
