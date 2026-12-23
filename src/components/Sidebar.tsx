import React from 'react';
import {
  Activity,
  Copy,
  FolderKanban,
  HardDrive,
  Images,
  Network,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SystemSnapshot } from '../types/electron';
import { formatBytes } from '../utils/format';

export type NavTab =
  | 'dashboard'
  | 'search'
  | 'media'
  | 'cleaner'
  | 'analyzer'
  | 'duplicates'
  | 'organizer'
  | 'network'
  | 'settings';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  snapshot: SystemSnapshot | null;
  isMac: boolean;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ReactNode; shortcut?: string }> = [
  { id: 'dashboard', label: '系统概览', icon: <Activity size={17} /> },
  { id: 'search', label: '快速查找', icon: <Search size={17} />, shortcut: '⌘K' },
  { id: 'media', label: '画廊', icon: <Images size={17} /> },
  { id: 'cleaner', label: '智能清理', icon: <Trash2 size={17} /> },
  { id: 'analyzer', label: '空间分析', icon: <HardDrive size={17} /> },
  { id: 'duplicates', label: '重复与空目录', icon: <Copy size={17} /> },
  { id: 'organizer', label: '文件智能整理', icon: <FolderKanban size={17} /> },
  { id: 'network', label: '网络诊断', icon: <Network size={17} /> },
  { id: 'settings', label: '设置与 AI', icon: <Settings size={17} /> },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  snapshot,
  isMac,
}) => {
  const ramPct = snapshot ? snapshot.memory.usagePercent : 0;
  const primaryDisk = snapshot?.disks[0];
  const diskPct = primaryDisk ? primaryDisk.usagePercent : 0;

  return (
    <aside className={`sidebar ${isMac ? 'is-mac' : ''}`}>
      <div className="brand titlebar-drag">
        <div className="brand-icon">
          <Sparkles size={18} />
        </div>
        <div>
          <div className="brand-title">TidyDisk</div>
          <div className="brand-sub">
            {isMac ? 'macOS 桌面版' : 'Windows 桌面版'}
          </div>
        </div>
      </div>

      <nav className="nav-list no-drag">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
            onClick={() => onSelectTab(item.id)}
          >
            {item.icon}
            <span style={{ flex: 1 }}>{item.label}</span>
            {item.shortcut && (
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  opacity: 0.65,
                  padding: '1px 5px',
                  borderRadius: 5,
                  background: 'var(--bg-subtle)',
                }}
              >
                {isMac ? item.shortcut : 'Ctrl+K'}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer no-drag">
        <div>
          <div className="mini-meter-row">
            <span className="muted">内存占用</span>
            <span style={{ fontWeight: 600 }}>{ramPct.toFixed(0)}%</span>
          </div>
          <div className="mini-meter-bar">
            <div
              className="mini-meter-fill"
              style={{
                width: `${Math.min(100, ramPct)}%`,
                background:
                  ramPct > 85 ? 'var(--danger)' : ramPct > 65 ? 'var(--warning)' : 'var(--accent)',
              }}
            />
          </div>
        </div>

        <div>
          <div className="mini-meter-row">
            <span className="muted">主磁盘可用</span>
            <span style={{ fontWeight: 600 }}>
              {primaryDisk ? formatBytes(primaryDisk.free, 1) : '--'}
            </span>
          </div>
          <div className="mini-meter-bar">
            <div
              className="mini-meter-fill"
              style={{
                width: `${Math.min(100, diskPct)}%`,
                background:
                  diskPct > 88 ? 'var(--danger)' : diskPct > 72 ? 'var(--warning)' : 'var(--success)',
              }}
            />
          </div>
        </div>
      </div>
    </aside>
  );
};
