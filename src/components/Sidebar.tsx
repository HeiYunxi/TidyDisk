import React from 'react';
import {
  Activity,
  AppWindow,
  Copy,
  FolderKanban,
  HardDrive,
  Images,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { SystemSnapshot } from '../types/electron';
import { formatBytes } from '../utils/format';

export type NavTab =
  | 'dashboard'
  | 'search'
  | 'media'
  | 'cleaner'
  | 'apps'
  | 'analyzer'
  | 'duplicates'
  | 'organizer'
  | 'network'
  | 'terminal'
  | 'settings';

export interface NavItemDef {
  id: NavTab;
  label: string;
  icon: React.ReactNode;
  shortcut?: string;
}

export interface NavGroupDef {
  id: string;
  label: string;
  items: NavItemDef[];
}

export const NAV_GROUPS: NavGroupDef[] = [
  {
    id: 'monitor',
    label: '监控与诊断',
    items: [
      { id: 'dashboard', label: '系统概览', icon: <Activity size={17} /> },
      { id: 'network', label: '网络诊断', icon: <Network size={17} /> },
      { id: 'terminal', label: '终端', icon: <Terminal size={17} /> },
    ],
  },
  {
    id: 'files',
    label: '文件与空间',
    items: [
      { id: 'search', label: '快速查找', icon: <Search size={17} />, shortcut: '⌘K' },
      { id: 'media', label: '画廊', icon: <Images size={17} /> },
      { id: 'analyzer', label: '空间分析', icon: <HardDrive size={17} /> },
      { id: 'duplicates', label: '重复与空目录', icon: <Copy size={17} /> },
    ],
  },
  {
    id: 'cleanup',
    label: '清理与整理',
    items: [
      { id: 'cleaner', label: '智能清理', icon: <Trash2 size={17} /> },
      { id: 'apps', label: '应用管理', icon: <AppWindow size={17} /> },
      { id: 'organizer', label: '文件智能整理', icon: <FolderKanban size={17} /> },
    ],
  },
];

/** Custom geometric TidyDisk emblem — layered precision disk & prism arc */
const TidyDiskMark: React.FC = () => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8.5" stroke="rgba(255,255,255,0.34)" strokeWidth="1.9" />
    <path
      d="M12 3.5A8.5 8.5 0 0 1 20.5 12"
      stroke="#ffffff"
      strokeWidth="2.3"
      strokeLinecap="round"
    />
    <path
      d="M6.4 17.6A8.5 8.5 0 0 1 6.4 6.4"
      stroke="rgba(255,255,255,0.82)"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
    <circle cx="12" cy="12" r="3.1" fill="#ffffff" />
    <circle cx="18.2" cy="6.2" r="1.4" fill="#7dd3fc" />
  </svg>
);

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  snapshot: SystemSnapshot | null;
  isMac: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  snapshot,
  isMac,
  collapsed,
  onToggleCollapse,
}) => {
  const ramPct = snapshot ? snapshot.memory.usagePercent : 0;
  const primaryDisk = snapshot?.disks[0];
  const diskPct = primaryDisk ? primaryDisk.usagePercent : 0;
  const diskFreeText = primaryDisk ? formatBytes(primaryDisk.free, 1) : '--';

  const ramColor =
    ramPct > 85 ? 'var(--danger)' : ramPct > 65 ? 'var(--warning)' : 'var(--accent)';
  const diskColor =
    diskPct > 88 ? 'var(--danger)' : diskPct > 72 ? 'var(--warning)' : 'var(--success)';

  const statusTooltip = `内存占用 ${ramPct.toFixed(0)}% · 主磁盘可用 ${diskFreeText}（已用 ${diskPct.toFixed(0)}%）`;

  return (
    <aside className={`sidebar ${isMac ? 'is-mac' : ''} ${collapsed ? 'collapsed' : ''}`}>
      <div className="brand titlebar-drag" title={collapsed ? 'TidyDisk' : undefined}>
        <div className="brand-icon">
          <TidyDiskMark />
        </div>
        {!collapsed && (
          <div className="brand-copy">
            <div className="brand-title">TidyDisk</div>
            <div className="brand-sub">{isMac ? 'macOS' : 'Windows'}</div>
          </div>
        )}
      </div>

      <nav className="nav-list no-drag" aria-label="主导航">
        {NAV_GROUPS.map((group, groupIdx) => (
          <div key={group.id} className="nav-group">
            {collapsed ? (
              groupIdx > 0 && <div className="nav-group-divider" aria-hidden="true" />
            ) : (
              <div className="nav-group-label">{group.label}</div>
            )}
            <div className="nav-group-items">
              {group.items.map((item) => {
                const shortcutLabel = item.shortcut
                  ? isMac
                    ? item.shortcut
                    : 'Ctrl+K'
                  : undefined;
                const tooltipText = shortcutLabel
                  ? `${item.label} (${shortcutLabel})`
                  : item.label;

                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                    onClick={() => onSelectTab(item.id)}
                    title={tooltipText}
                    aria-label={item.label}
                    aria-current={activeTab === item.id ? 'page' : undefined}
                  >
                    <span className="nav-item-icon">{item.icon}</span>
                    {!collapsed && <span className="nav-item-label">{item.label}</span>}
                    {!collapsed && shortcutLabel && (
                      <span className="nav-shortcut mono">{shortcutLabel}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="sidebar-bottom no-drag">
        {collapsed ? (
          <button
            type="button"
            className="sidebar-status-compact"
            title={`${statusTooltip}（点击查看系统概览）`}
            aria-label={statusTooltip}
            onClick={() => onSelectTab('dashboard')}
          >
            <div className="compact-meter-row">
              <span className="compact-meter-dot" style={{ background: ramColor }} />
              <div className="compact-meter-track">
                <div
                  className="compact-meter-fill"
                  style={{ width: `${Math.min(100, ramPct)}%`, background: ramColor }}
                />
              </div>
            </div>
            <div className="compact-meter-row">
              <span className="compact-meter-dot" style={{ background: diskColor }} />
              <div className="compact-meter-track">
                <div
                  className="compact-meter-fill"
                  style={{ width: `${Math.min(100, diskPct)}%`, background: diskColor }}
                />
              </div>
            </div>
          </button>
        ) : (
          <div className="sidebar-status-card" title={statusTooltip}>
            <button
              type="button"
              className="sidebar-meter-btn"
              onClick={() => onSelectTab('dashboard')}
              title="点击查看内存与 CPU 实时监控"
            >
              <div className="mini-meter-row">
                <span className="muted">内存占用</span>
                <span style={{ fontWeight: 650, color: 'var(--text-primary)' }}>
                  {ramPct.toFixed(0)}%
                </span>
              </div>
              <div className="mini-meter-bar">
                <div
                  className="mini-meter-fill"
                  style={{
                    width: `${Math.min(100, ramPct)}%`,
                    background: ramColor,
                  }}
                />
              </div>
            </button>

            <button
              type="button"
              className="sidebar-meter-btn"
              onClick={() => onSelectTab('analyzer')}
              title="点击分析主磁盘空间占用"
            >
              <div className="mini-meter-row">
                <span className="muted">主磁盘可用</span>
                <span style={{ fontWeight: 650, color: 'var(--text-primary)' }}>
                  {diskFreeText}
                </span>
              </div>
              <div className="mini-meter-bar">
                <div
                  className="mini-meter-fill"
                  style={{
                    width: `${Math.min(100, diskPct)}%`,
                    background: diskColor,
                  }}
                />
              </div>
            </button>
          </div>
        )}

        <div className="sidebar-footer-actions">
          <button
            type="button"
            className={`nav-item sidebar-settings-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => onSelectTab('settings')}
            title="设置与 AI"
            aria-label="设置与 AI"
            aria-current={activeTab === 'settings' ? 'page' : undefined}
          >
            <span className="nav-item-icon">
              <Settings size={17} />
            </span>
            {!collapsed && <span className="nav-item-label">设置与 AI</span>}
          </button>

          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </div>
    </aside>
  );
};
