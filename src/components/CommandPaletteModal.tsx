import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  Camera,
  Cat,
  Clipboard,
  Copy,
  EyeOff,
  FolderKanban,
  FolderOpen,
  Globe,
  HardDrive,
  Images,
  Lock,
  Monitor,
  Moon,
  Network,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  QuickActionKind,
  QuickDirectory,
  ScreenshotMode,
  TerminalCommandPreset,
  ThemeMode,
} from '../types/electron';
import type { NavTab } from './Sidebar';

export interface CommandPaletteItem {
  id: string;
  group: 'quick' | 'navigate' | 'appearance' | 'dirs' | 'terminal';
  title: string;
  subtitle?: string;
  keywords: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
}

interface CommandPaletteModalProps {
  open: boolean;
  isMac: boolean;
  settings: AppSettings;
  quickDirs: QuickDirectory[];
  terminalPresets: TerminalCommandPreset[];
  pinnedCount: number;
  onClose: () => void;
  onSelectTab: (tab: NavTab) => void;
  onScreenshot: (mode: ScreenshotMode, pin: boolean) => void;
  onPinClipboard: () => void;
  onCloseAllPins: () => void;
  onRunQuickAction: (kind: QuickActionKind) => void;
  onSwitchTheme: (theme: ThemeMode) => void;
  onTogglePet: () => void;
  onOpenInTerminal: (cwd?: string, command?: string, runImmediately?: boolean) => void;
}

const RECENT_STORAGE_KEY = 'tidydisk-palette-recent-v1';

const GROUP_LABELS: Record<CommandPaletteItem['group'], string> = {
  quick: '快捷操作',
  navigate: '页面跳转',
  appearance: '外观与桌宠',
  dirs: '常用目录',
  terminal: '终端命令',
};

const GROUP_ORDER: CommandPaletteItem['group'][] = [
  'quick',
  'navigate',
  'appearance',
  'dirs',
  'terminal',
];

function loadRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentId(id: string): void {
  try {
    const prev = loadRecentIds().filter((x) => x !== id);
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify([id, ...prev].slice(0, 6)));
  } catch {
    // Ignore storage errors
  }
}

export function matchPaletteQuery(item: Pick<CommandPaletteItem, 'title' | 'subtitle' | 'keywords'>, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  const tokens = q.split(/\s+/).filter(Boolean);
  const titleLower = item.title.toLowerCase();
  const hay = `${titleLower} ${(item.subtitle || '').toLowerCase()} ${item.keywords.toLowerCase()}`;

  for (const tok of tokens) {
    if (!hay.includes(tok)) return 0;
  }

  if (titleLower === q) return 100;
  if (titleLower.startsWith(q)) return 80;
  if (titleLower.includes(q)) return 60;
  return 30;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  isMac,
  settings,
  quickDirs,
  terminalPresets,
  pinnedCount,
  onClose,
  onSelectTab,
  onScreenshot,
  onPinClipboard,
  onCloseAllPins,
  onRunQuickAction,
  onSwitchTheme,
  onTogglePet,
  onOpenInTerminal,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentIds());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const modAlt = isMac ? '⌥⌘' : 'Alt+Ctrl+';
    const items: CommandPaletteItem[] = [
      // Quick actions
      {
        id: 'qa-shot-pin',
        group: 'quick',
        title: '区域截图并悬浮贴图',
        subtitle: '框选截图后直接置顶悬浮贴在屏幕',
        keywords: 'screenshot pin jietu xuanfu tietu 截图 贴图 悬浮 置顶 snip',
        shortcut: `${modAlt}F`,
        icon: <Pin size={15} />,
        run: () => onScreenshot('area', true),
      },
      {
        id: 'qa-shot-area',
        group: 'quick',
        title: '区域截图',
        subtitle: '框选区域保存 PNG 并复制到剪贴板',
        keywords: 'screenshot area jietu 截图 框选 snip capture',
        shortcut: `${modAlt}S`,
        icon: <Camera size={15} />,
        run: () => onScreenshot('area', false),
      },
      {
        id: 'qa-shot-full',
        group: 'quick',
        title: '全屏截图',
        subtitle: '截取完整屏幕并复制到剪贴板',
        keywords: 'screenshot full screen quanping jietu 全屏 截图',
        icon: <Monitor size={15} />,
        run: () => onScreenshot('full', false),
      },
      {
        id: 'qa-shot-window',
        group: 'quick',
        title: '窗口截图',
        subtitle: '选取单个应用窗口截图并复制',
        keywords: 'screenshot window chuangkou jietu 窗口 截图',
        icon: <AppWindow size={15} />,
        run: () => onScreenshot('window', false),
      },
      {
        id: 'qa-pin-clipboard',
        group: 'quick',
        title: '剪贴板图片悬浮贴图',
        subtitle: '将已复制的图片置顶悬浮到屏幕',
        keywords: 'pin clipboard paste tietu xuanfu 剪贴板 贴图 悬浮',
        shortcut: `${modAlt}V`,
        icon: <Clipboard size={15} />,
        run: () => onPinClipboard(),
      },
      ...(pinnedCount > 0
        ? [
            {
              id: 'qa-pin-close-all',
              group: 'quick' as const,
              title: `关闭全部悬浮贴图 (${pinnedCount})`,
              keywords: 'close all pin tietu xuanfu 关闭 贴图 悬浮',
              icon: <PinOff size={15} />,
              run: () => onCloseAllPins(),
            },
          ]
        : []),
      {
        id: 'qa-copy-ip',
        group: 'quick',
        title: '复制本机局域网 IP',
        keywords: 'copy ip ipv4 address network wangluo 复制 本机 ip',
        icon: <Globe size={15} />,
        run: () => onRunQuickAction('copy-ip'),
      },
      {
        id: 'qa-flush-dns',
        group: 'quick',
        title: '刷新系统 DNS 缓存',
        keywords: 'flush dns cache network 刷新 缓存 网络',
        icon: <RefreshCw size={15} />,
        run: () => onRunQuickAction('flush-dns'),
      },
      {
        id: 'qa-toggle-hidden',
        group: 'quick',
        title: isMac ? '切换 Finder 显示/隐藏隐藏文件' : '切换资源管理器显示隐藏文件',
        keywords: 'hidden files dotfiles finder explorer 隐藏文件',
        icon: <EyeOff size={15} />,
        run: () => onRunQuickAction('toggle-hidden-files'),
      },
      {
        id: 'qa-open-shots-dir',
        group: 'quick',
        title: '打开截图保存目录',
        keywords: 'screenshot folder dir 截图 文件夹 目录',
        icon: <FolderOpen size={15} />,
        run: () => onRunQuickAction('open-screenshots-dir'),
      },
      {
        id: 'qa-lock-screen',
        group: 'quick',
        title: '一键息屏锁屏',
        keywords: 'lock screen sleep suoping 锁屏 息屏',
        icon: <Lock size={15} />,
        run: () => onRunQuickAction('lock-screen'),
      },

      // Navigation
      {
        id: 'nav-dashboard',
        group: 'navigate',
        title: '系统概览',
        keywords: 'dashboard cpu ram memory process 系统 概览 内存 进程',
        icon: <Activity size={15} />,
        run: () => onSelectTab('dashboard'),
      },
      {
        id: 'nav-network',
        group: 'navigate',
        title: '网络诊断',
        keywords: 'network ping dns port tcp 网络 诊断 端口',
        icon: <Network size={15} />,
        run: () => onSelectTab('network'),
      },
      {
        id: 'nav-terminal',
        group: 'navigate',
        title: '内置终端',
        keywords: 'terminal shell bash zsh cli 终端 命令',
        icon: <Terminal size={15} />,
        run: () => onSelectTab('terminal'),
      },
      {
        id: 'nav-search',
        group: 'navigate',
        title: '快速查找',
        keywords: 'search find file 查找 搜索 文件',
        shortcut: isMac ? '⌘K' : 'Ctrl+K',
        icon: <Search size={15} />,
        run: () => onSelectTab('search'),
      },
      {
        id: 'nav-media',
        group: 'navigate',
        title: '画廊',
        keywords: 'gallery media photo video 画廊 图片 视频',
        icon: <Images size={15} />,
        run: () => onSelectTab('media'),
      },
      {
        id: 'nav-analyzer',
        group: 'navigate',
        title: '空间分析',
        keywords: 'analyzer disk space treemap 空间 分析 磁盘 大文件',
        icon: <HardDrive size={15} />,
        run: () => onSelectTab('analyzer'),
      },
      {
        id: 'nav-duplicates',
        group: 'navigate',
        title: '重复与空目录',
        keywords: 'duplicates empty folder 重复 文件 空目录',
        icon: <Copy size={15} />,
        run: () => onSelectTab('duplicates'),
      },
      {
        id: 'nav-cleaner',
        group: 'navigate',
        title: '智能清理',
        keywords: 'cleaner junk cache trash 智能 清理 垃圾 缓存',
        icon: <Trash2 size={15} />,
        run: () => onSelectTab('cleaner'),
      },
      {
        id: 'nav-apps',
        group: 'navigate',
        title: '应用管理与卸载',
        keywords: 'apps uninstall startup 应用 管理 卸载 残留 启动项',
        icon: <AppWindow size={15} />,
        run: () => onSelectTab('apps'),
      },
      {
        id: 'nav-organizer',
        group: 'navigate',
        title: '文件智能整理',
        keywords: 'organizer sort ai 文件 整理 归类',
        icon: <FolderKanban size={15} />,
        run: () => onSelectTab('organizer'),
      },
      {
        id: 'nav-settings',
        group: 'navigate',
        title: '设置与 AI',
        keywords: 'settings preferences theme ai shortcut 设置 主题 快捷键',
        icon: <Settings size={15} />,
        run: () => onSelectTab('settings'),
      },

      // Appearance & Pet
      {
        id: 'theme-light',
        group: 'appearance',
        title: '切换明亮主题',
        keywords: 'theme light white 主题 明亮 浅色',
        icon: <Sun size={15} />,
        run: () => onSwitchTheme('light'),
      },
      {
        id: 'theme-dark',
        group: 'appearance',
        title: '切换深色主题',
        keywords: 'theme dark night 主题 深色 暗黑',
        icon: <Moon size={15} />,
        run: () => onSwitchTheme('dark'),
      },
      {
        id: 'theme-dev',
        group: 'appearance',
        title: '切换极客终端主题 (Dev)',
        keywords: 'theme dev programmer geek terminal 极客 程序员 技术 主题',
        icon: <Terminal size={15} />,
        run: () => onSwitchTheme('dev'),
      },
      {
        id: 'pet-toggle',
        group: 'appearance',
        title: settings.showDesktopPet ? '隐藏桌面桌宠' : '开启桌面桌宠',
        keywords: 'pet widget toggle 桌宠 悬浮 隐藏 开启',
        icon: <Cat size={15} />,
        run: () => onTogglePet(),
      },
    ];

    // Quick directories
    for (const dir of quickDirs.filter((d) => d.exists)) {
      items.push({
        id: `dir-open-${dir.id}`,
        group: 'dirs',
        title: `打开「${dir.label}」`,
        subtitle: dir.path,
        keywords: `folder open dir ${dir.label} ${dir.path} 打开 目录`,
        icon: <FolderOpen size={15} />,
        run: () => void window.tidyApi.openPath(dir.path),
      });
      items.push({
        id: `dir-term-${dir.id}`,
        group: 'dirs',
        title: `在终端打开「${dir.label}」`,
        subtitle: dir.path,
        keywords: `terminal cd dir ${dir.label} ${dir.path} 终端 打开`,
        icon: <Terminal size={15} />,
        run: () => onOpenInTerminal(dir.path),
      });
    }

    // Terminal presets
    const mergedPresets = [
      ...(settings.customTerminalCommands || []),
      ...terminalPresets,
    ];
    for (const preset of mergedPresets) {
      items.push({
        id: `term-${preset.id}`,
        group: 'terminal',
        title: preset.name,
        subtitle: preset.command,
        keywords: `terminal command run ${preset.name} ${preset.command} ${preset.category} 终端 命令`,
        icon: <Terminal size={15} />,
        run: () => onOpenInTerminal(undefined, preset.command, true),
      });
    }

    return items;
  }, [
    isMac,
    onCloseAllPins,
    onOpenInTerminal,
    onPinClipboard,
    onRunQuickAction,
    onScreenshot,
    onSelectTab,
    onSwitchTheme,
    onTogglePet,
    pinnedCount,
    quickDirs,
    settings.customTerminalCommands,
    settings.showDesktopPet,
    terminalPresets,
  ]);

  const flatVisibleItems = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      const byId = new Map(allItems.map((it) => [it.id, it]));
      const recents = recentIds
        .map((id) => byId.get(id))
        .filter((it): it is CommandPaletteItem => Boolean(it));
      const recentSet = new Set(recents.map((it) => it.id));
      const rest = allItems.filter((it) => !recentSet.has(it.id) && it.group !== 'terminal');
      // Show top quick/nav/appearance/dirs when empty (plus top 6 terminal presets)
      const topTerm = allItems.filter((it) => !recentSet.has(it.id) && it.group === 'terminal').slice(0, 6);
      return { recents, items: [...rest, ...topTerm] };
    }

    const scored = allItems
      .map((item) => ({ item, score: matchPaletteQuery(item, trimmed) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    return { recents: [] as CommandPaletteItem[], items: scored.map((x) => x.item) };
  }, [allItems, query, recentIds]);

  const orderedEntries = useMemo(() => {
    const rows: Array<
      | { kind: 'header'; key: string; label: string }
      | { kind: 'item'; key: string; item: CommandPaletteItem; index: number }
    > = [];
    let idx = 0;

    if (flatVisibleItems.recents.length > 0) {
      rows.push({ kind: 'header', key: 'hdr-recent', label: '最近使用' });
      for (const item of flatVisibleItems.recents) {
        rows.push({ kind: 'item', key: `rec-${item.id}`, item, index: idx++ });
      }
    }

    if (query.trim()) {
      for (const item of flatVisibleItems.items) {
        rows.push({ kind: 'item', key: item.id, item, index: idx++ });
      }
    } else {
      for (const grp of GROUP_ORDER) {
        const grpItems = flatVisibleItems.items.filter((i) => i.group === grp);
        if (grpItems.length === 0) continue;
        rows.push({ kind: 'header', key: `hdr-${grp}`, label: GROUP_LABELS[grp] });
        for (const item of grpItems) {
          rows.push({ kind: 'item', key: item.id, item, index: idx++ });
        }
      }
    }

    return { rows, totalItems: idx };
  }, [flatVisibleItems, query]);

  const selectableItems = useMemo(
    () => orderedEntries.rows.filter((r): r is { kind: 'item'; key: string; item: CommandPaletteItem; index: number } => r.kind === 'item').map((r) => r.item),
    [orderedEntries]
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setRecentIds(loadRecentIds());
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-palette-idx="${activeIndex}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  const executeItem = (item: CommandPaletteItem) => {
    saveRecentId(item.id);
    setRecentIds(loadRecentIds());
    onClose();
    void item.run();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) {
        e.preventDefault();
        setActiveIndex((prev) =>
          selectableItems.length > 0 ? (prev + 1) % selectableItems.length : 0
        );
      } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setActiveIndex((prev) =>
          selectableItems.length > 0
            ? (prev - 1 + selectableItems.length) % selectableItems.length
            : 0
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = selectableItems[activeIndex];
        if (target) executeItem(target);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeIndex, onClose, open, selectableItems]);

  if (!open) return null;

  return (
    <div className="modal-backdrop palette-backdrop" onClick={onClose}>
      <div
        className="palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="快捷键命令面板"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palette-search-row">
          <Search size={16} className="palette-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入命令、页面或快捷操作（如：截图、贴图、IP、DNS、终端）..."
          />
          {query && (
            <button
              type="button"
              className="palette-clear-btn"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
            >
              <X size={14} />
            </button>
          )}
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div className="palette-list" ref={listRef}>
          {orderedEntries.totalItems === 0 ? (
            <div className="palette-empty">未找到匹配的命令</div>
          ) : (
            orderedEntries.rows.map((row) => {
              if (row.kind === 'header') {
                return (
                  <div key={row.key} className="palette-group-label">
                    {row.label}
                  </div>
                );
              }
              const isSelected = row.index === activeIndex;
              return (
                <button
                  key={row.key}
                  type="button"
                  data-palette-idx={row.index}
                  className={`palette-item ${isSelected ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIndex(row.index)}
                  onClick={() => executeItem(row.item)}
                >
                  <span className="palette-item-icon">{row.item.icon}</span>
                  <span className="palette-item-body">
                    <span className="palette-item-title">{row.item.title}</span>
                    {row.item.subtitle && (
                      <span className="palette-item-sub mono truncate">{row.item.subtitle}</span>
                    )}
                  </span>
                  {row.item.shortcut && <kbd className="palette-kbd">{row.item.shortcut}</kbd>}
                </button>
              );
            })
          )}
        </div>

        <div className="palette-footer">
          <span>
            <kbd className="palette-kbd">↑↓</kbd> 选择
          </span>
          <span>
            <kbd className="palette-kbd">↵</kbd> 执行
          </span>
          <span>
            <kbd className="palette-kbd">{isMac ? '⌥⌘F' : 'Alt+Ctrl+F'}</kbd> 全局截图悬浮
          </span>
          <span>
            <kbd className="palette-kbd">{isMac ? '⌥⌘V' : 'Alt+Ctrl+V'}</kbd> 剪贴板贴图
          </span>
        </div>
      </div>
    </div>
  );
};
