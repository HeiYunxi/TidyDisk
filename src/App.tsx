import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  Camera,
  Cat,
  Command,
  Copy,
  FolderKanban,
  HardDrive,
  Images,
  Moon,
  Network,
  Pin,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  DeleteMode,
  QuickActionKind,
  QuickDirectory,
  ScreenshotMode,
  SystemSnapshot,
  TerminalCommandPreset,
  ThemeMode,
} from './types/electron';
import { NavTab, Sidebar } from './components/Sidebar';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { useToast } from './components/ToastProvider';
import { DashboardView } from './components/DashboardView';
import { SearchView } from './components/SearchView';
import { MediaGalleryView } from './components/MediaGalleryView';
import { CleanerView } from './components/CleanerView';
import { AppManagerView } from './components/AppManagerView';
import { AnalyzerView } from './components/AnalyzerView';
import { DuplicatesView } from './components/DuplicatesView';
import { OrganizerView } from './components/OrganizerView';
import { NetworkView } from './components/NetworkView';
import { TerminalLaunchRequest, TerminalView } from './components/TerminalView';
import { SettingsView } from './components/SettingsView';

interface TabMeta {
  title: string;
  icon: React.ReactNode;
}

const TAB_META: Record<NavTab, TabMeta> = {
  dashboard: {
    title: '系统概览',
    icon: <Activity size={16} />,
  },
  search: {
    title: '快速查找',
    icon: <Search size={16} />,
  },
  media: {
    title: '画廊',
    icon: <Images size={16} />,
  },
  cleaner: {
    title: '智能清理',
    icon: <Trash2 size={16} />,
  },
  apps: {
    title: '应用管理',
    icon: <AppWindow size={16} />,
  },
  analyzer: {
    title: '空间分析',
    icon: <HardDrive size={16} />,
  },
  duplicates: {
    title: '重复与空目录',
    icon: <Copy size={16} />,
  },
  organizer: {
    title: '文件智能整理',
    icon: <FolderKanban size={16} />,
  },
  network: {
    title: '网络诊断',
    icon: <Network size={16} />,
  },
  terminal: {
    title: '终端',
    icon: <Terminal size={16} />,
  },
  settings: {
    title: '设置与 AI',
    icon: <Settings size={16} />,
  },
};

const SIDEBAR_COLLAPSED_KEY = 'tidydisk-sidebar-collapsed';

const FALLBACK_SETTINGS: AppSettings = {
  minimizeToTray: true,
  showTrayStats: true,
  showDesktopPet: true,
  petSkin: 'cat',
  petLocked: false,
  petOpacity: 1,
  petSnapToEdge: true,
  autoLaunch: false,
  deleteMode: 'trash',
  theme: 'light',
  surfaceStyle: 'solid',
  accentColor: 'ocean',
  aiConfig: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    customPrompt: '',
  },
  watchConfig: {
    enabled: false,
    targetDir: '',
    strategy: 'by-type',
    dateFormat: 'YYYY-MM',
    debounceSeconds: 5,
  },
  whitelistPaths: [],
  customCleanerRules: [],
  customTerminalCommands: [],
  globalShortcutsEnabled: true,
  screenshotDir: '',
};

export function App() {
  const isMac = window.tidyApi?.platform === 'darwin';
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [visitedTabs, setVisitedTabs] = useState<Set<NavTab>>(() => new Set<NavTab>(['dashboard']));
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [quickDirs, setQuickDirs] = useState<QuickDirectory[]>([]);
  const [terminalPresets, setTerminalPresets] = useState<TerminalCommandPreset[]>([]);
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [analyzerTarget, setAnalyzerTarget] = useState<string>('');
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [pinnedCount, setPinnedCount] = useState<number>(0);
  const [terminalLaunchRequest, setTerminalLaunchRequest] =
    useState<TerminalLaunchRequest | null>(null);
  const terminalReqSeqRef = useRef<number>(0);
  const [osDark, setOsDark] = useState<boolean>(() => {
    try {
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const handleChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
    setOsDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const isDevTheme = settings.theme === 'dev';
  const effectiveTheme: 'light' | 'dark' =
    settings.theme === 'system'
      ? osDark
        ? 'dark'
        : 'light'
      : settings.theme === 'dev'
      ? 'dark'
      : settings.theme;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
    if (isDevTheme) {
      document.documentElement.setAttribute('data-style', 'dev');
    } else {
      document.documentElement.removeAttribute('data-style');
    }
  }, [effectiveTheme, isDevTheme]);

  useEffect(() => {
    const surface = settings.surfaceStyle || 'solid';
    const accent = settings.accentColor || 'ocean';
    document.documentElement.setAttribute('data-surface', surface);
    document.documentElement.setAttribute('data-accent', accent);
  }, [settings.surfaceStyle, settings.accentColor]);

  useEffect(() => {
    const width = sidebarCollapsed ? '68px' : '236px';
    document.documentElement.style.setProperty('--sidebar-width', width);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
  }, [sidebarCollapsed]);

  const selectTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, []);

  const applySnapshot = useCallback((snap: SystemSnapshot) => {
    setSnapshot(snap);
    setCpuHistory((prev) => [...prev.slice(-29), snap.cpu.usagePercent]);
    setRamHistory((prev) => [...prev.slice(-29), snap.memory.usagePercent]);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const snap = await window.tidyApi.getSystemSnapshot();
      applySnapshot(snap);
    } catch {
      // Ignore transient errors
    }
  }, [applySnapshot]);

  useEffect(() => {
    void fetchSnapshot();
    const unsubSnapshot = window.tidyApi.onSystemSnapshot(applySnapshot);

    void window.tidyApi.getQuickDirectories().then(setQuickDirs);
    void window.tidyApi.getSettings().then(setSettings);
    void window.tidyApi.terminalGetPresets().then(setTerminalPresets).catch(() => {});
    void window.tidyApi.getPinnedImageCount().then(setPinnedCount).catch(() => {});

    const unsubscribe = window.tidyApi.onNavigate((tab) => {
      if (tab in TAB_META) {
        selectTab(tab as NavTab);
      }
    });

    const unsubSettings = window.tidyApi.onSettingsChanged((next) => {
      setSettings(next);
    });

    const unsubPalette = window.tidyApi.onOpenCommandPalette(() => {
      setPaletteOpen(true);
    });

    const unsubPinCount = window.tidyApi.onPinCountChanged((count) => {
      setPinnedCount(count);
    });

    const unsubScreenshot = window.tidyApi.onScreenshotDone((res) => {
      if (!res.ok) return;
      const actions: Array<{ label: string; onClick: () => void }> = [];
      if (res.filePath && !res.pinnedId) {
        const fp = res.filePath;
        actions.push({
          label: '悬浮贴图',
          onClick: () => void window.tidyApi.pinImageFromFile(fp),
        });
      }
      if (res.filePath) {
        const fp = res.filePath;
        actions.push({
          label: '定位',
          onClick: () => void window.tidyApi.showItemInFolder(fp),
        });
      }
      toast.success(res.message || '截图已完成', { actions });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && lower === 'k') {
        e.preventDefault();
        setPaletteOpen(false);
        selectTab('search');
      } else if ((e.metaKey || e.ctrlKey) && lower === 'p') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      unsubSnapshot();
      unsubscribe();
      unsubSettings();
      unsubPalette();
      unsubPinCount();
      unsubScreenshot();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [applySnapshot, fetchSnapshot, selectTab, toast]);

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await window.tidyApi.saveSettings(next);
    setSettings(saved);
  };

  const handleDeleteModeChange = (mode: DeleteMode) => {
    void handleSaveSettings({ ...settings, deleteMode: mode });
  };

  const toggleTheme = () => {
    const nextTheme =
      settings.theme === 'light'
        ? 'dark'
        : settings.theme === 'dark'
        ? 'dev'
        : settings.theme === 'dev'
        ? 'light'
        : effectiveTheme === 'dark'
        ? 'dev'
        : 'dark';
    void handleSaveSettings({ ...settings, theme: nextTheme });
  };

  const handleAnalyzeFromDashboard = (mount: string) => {
    const fallbackHome = quickDirs.find((d) => d.id === 'home')?.path || mount;
    setAnalyzerTarget(mount || fallbackHome);
    selectTab('analyzer');
  };

  const handleOpenInTerminal = useCallback(
    (cwd?: string, command?: string, runImmediately?: boolean) => {
      const nextId = ++terminalReqSeqRef.current;
      setTerminalLaunchRequest({
        id: nextId,
        cwd,
        command,
        runImmediately,
      });
      selectTab('terminal');
    },
    [selectTab]
  );

  const handleConsumeTerminalLaunchRequest = useCallback(() => {
    setTerminalLaunchRequest(null);
  }, []);

  const handleScreenshot = useCallback(
    async (mode: ScreenshotMode, pin: boolean) => {
      const res = await window.tidyApi.captureScreenshot({
        mode,
        pin,
        hideMainWindow: true,
      });
      if (!res.ok && !res.canceled) {
        toast.error(res.message || '截图失败');
      }
    },
    [toast]
  );

  const handlePinClipboard = useCallback(async () => {
    const res = await window.tidyApi.pinImageFromClipboard();
    if (res.ok) {
      toast.success('已将剪贴板图片悬浮贴屏');
    } else {
      toast.warning(res.message || '剪贴板中当前没有图片');
    }
  }, [toast]);

  const handleCloseAllPins = useCallback(async () => {
    const closed = await window.tidyApi.closeAllPinnedImages();
    if (closed > 0) {
      toast.info(`已关闭 ${closed} 张悬浮贴图`);
    }
  }, [toast]);

  const handleRunQuickAction = useCallback(
    async (kind: QuickActionKind) => {
      const res = await window.tidyApi.runQuickAction(kind);
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    },
    [toast]
  );

  const handleSwitchTheme = useCallback(
    (theme: ThemeMode) => {
      void handleSaveSettings({ ...settings, theme });
    },
    [settings]
  );

  const currentMeta = TAB_META[activeTab];
  const themeTooltip =
    settings.theme === 'dev'
      ? '当前：极客终端主题（点击切回明亮）'
      : settings.theme === 'dark'
      ? '当前：深色主题（点击切换为极客终端）'
      : settings.theme === 'system'
      ? `当前跟随系统（${effectiveTheme === 'dark' ? '深色' : '浅色'}），点击切换主题`
      : '当前：明亮主题（点击切换为深色）';

  return (
    <div
      className="app-shell"
      style={{ '--sidebar-width': sidebarCollapsed ? '68px' : '236px' } as React.CSSProperties}
    >
      <Sidebar
        activeTab={activeTab}
        onSelectTab={selectTab}
        snapshot={snapshot}
        isMac={isMac}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
      />

      <main className="main-area">
        <header className="topbar titlebar-drag">
          <div className="topbar-heading">
            <span className="topbar-icon-badge" aria-hidden="true">
              {currentMeta.icon}
            </span>
            <h1 className="topbar-title">{currentMeta.title}</h1>
          </div>

          <div className="topbar-actions no-drag">
            <button
              type="button"
              className="topbar-search-trigger"
              title={`快捷键命令面板 (${isMac ? '⌘P / ⌥⌘P' : 'Ctrl+P / Alt+Ctrl+P'})`}
              aria-label="打开命令面板"
              onClick={() => setPaletteOpen(true)}
            >
              <Command size={13} />
              <span>命令面板</span>
              <kbd className="topbar-kbd">{isMac ? '⌘P' : 'Ctrl+P'}</kbd>
            </button>

            <button
              type="button"
              className={`topbar-pet-btn ${pinnedCount > 0 ? 'active' : ''}`}
              title={`区域截图并悬浮贴图 (${isMac ? '⌥⌘F' : 'Alt+Ctrl+F'})`}
              onClick={() => void handleScreenshot('area', true)}
            >
              <Pin size={13} />
              <span>{pinnedCount > 0 ? `贴图 ${pinnedCount}` : '截图悬浮'}</span>
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title={`区域截图 (${isMac ? '⌥⌘S' : 'Alt+Ctrl+S'})`}
              aria-label="区域截图"
              onClick={() => void handleScreenshot('area', false)}
            >
              <Camera size={15} />
            </button>

            <button
              type="button"
              className={`topbar-pet-btn ${settings.showDesktopPet ? 'active' : ''}`}
              title="开启/隐藏桌面悬浮监控桌宠"
              aria-pressed={settings.showDesktopPet}
              onClick={() => void window.tidyApi.toggleDesktopPet()}
            >
              <Cat size={14} />
              <span>{settings.showDesktopPet ? '桌宠' : '开启桌宠'}</span>
              {settings.showDesktopPet && <span className="status-dot status-dot-live" />}
            </button>

            <button
              type="button"
              className={`topbar-safe-pill ${
                settings.deleteMode === 'permanent' ? 'caution' : 'safe'
              }`}
              title="点击前往设置修改默认清理安全模式"
              onClick={() => selectTab('settings')}
            >
              <span
                className={`status-dot ${
                  settings.deleteMode === 'permanent' ? 'status-dot-danger' : ''
                }`}
              />
              {settings.deleteMode === 'permanent' ? (
                <>
                  <ShieldAlert size={13} />
                  <span>彻底删除</span>
                </>
              ) : (
                <>
                  <ShieldCheck size={13} />
                  <span>废纸篓模式</span>
                </>
              )}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title={themeTooltip}
              aria-label={themeTooltip}
              onClick={toggleTheme}
            >
              {isDevTheme ? (
                <Terminal size={16} />
              ) : effectiveTheme === 'dark' ? (
                <Sun size={16} />
              ) : (
                <Moon size={16} />
              )}
            </button>
          </div>
        </header>

        <div className={`content-scroll ${activeTab === 'terminal' ? 'content-scroll-terminal' : ''}`}>
          <div className={`page-container ${activeTab === 'terminal' ? 'page-container-terminal' : ''}`}>
            {visitedTabs.has('dashboard') && (
              <div
                className={activeTab === 'dashboard' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'dashboard' ? 'block' : 'none' }}
              >
                <DashboardView
                  snapshot={snapshot}
                  cpuHistory={cpuHistory}
                  ramHistory={ramHistory}
                  onRefresh={() => void fetchSnapshot()}
                  onNavigate={selectTab}
                  onAnalyzePath={handleAnalyzeFromDashboard}
                />
              </div>
            )}

            {visitedTabs.has('search') && (
              <div
                className={activeTab === 'search' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'search' ? 'block' : 'none' }}
              >
                <SearchView
                  quickDirs={quickDirs}
                  deleteMode={settings.deleteMode}
                  onCleaned={() => void fetchSnapshot()}
                  onOpenInTerminal={handleOpenInTerminal}
                />
              </div>
            )}

            {visitedTabs.has('media') && (
              <div
                className={activeTab === 'media' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'media' ? 'block' : 'none' }}
              >
                <MediaGalleryView
                  deleteMode={settings.deleteMode}
                  onCleaned={() => void fetchSnapshot()}
                />
              </div>
            )}

            {visitedTabs.has('cleaner') && (
              <div
                className={activeTab === 'cleaner' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'cleaner' ? 'block' : 'none' }}
              >
                <CleanerView
                  deleteMode={settings.deleteMode}
                  whitelistPaths={settings.whitelistPaths || []}
                  customRules={settings.customCleanerRules || []}
                  onChangeDeleteMode={handleDeleteModeChange}
                  onUpdateCleanerConfig={(whitelistPaths, customCleanerRules) =>
                    handleSaveSettings({
                      ...settings,
                      whitelistPaths,
                      customCleanerRules,
                    })
                  }
                  onCleaned={() => void fetchSnapshot()}
                />
              </div>
            )}

            {visitedTabs.has('apps') && (
              <div
                className={activeTab === 'apps' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'apps' ? 'block' : 'none' }}
              >
                <AppManagerView
                  deleteMode={settings.deleteMode}
                  onCleaned={() => void fetchSnapshot()}
                  onOpenInTerminal={handleOpenInTerminal}
                />
              </div>
            )}

            {visitedTabs.has('analyzer') && (
              <div
                className={activeTab === 'analyzer' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'analyzer' ? 'block' : 'none' }}
              >
                <AnalyzerView
                  initialPath={analyzerTarget}
                  quickDirs={quickDirs}
                  deleteMode={settings.deleteMode}
                  onCleaned={() => void fetchSnapshot()}
                  onOpenInTerminal={handleOpenInTerminal}
                />
              </div>
            )}

            {visitedTabs.has('duplicates') && (
              <div
                className={activeTab === 'duplicates' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'duplicates' ? 'block' : 'none' }}
              >
                <DuplicatesView
                  quickDirs={quickDirs}
                  deleteMode={settings.deleteMode}
                  onCleaned={() => void fetchSnapshot()}
                />
              </div>
            )}

            {visitedTabs.has('organizer') && (
              <div
                className={activeTab === 'organizer' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'organizer' ? 'block' : 'none' }}
              >
                <OrganizerView
                  quickDirs={quickDirs}
                  aiConfig={settings.aiConfig}
                  watchConfig={settings.watchConfig}
                  onOpenSettings={() => selectTab('settings')}
                  onOpenInTerminal={handleOpenInTerminal}
                />
              </div>
            )}

            {visitedTabs.has('network') && (
              <div
                className={activeTab === 'network' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'network' ? 'block' : 'none' }}
              >
                <NetworkView
                  isActive={activeTab === 'network'}
                  onOpenInTerminal={handleOpenInTerminal}
                />
              </div>
            )}

            {visitedTabs.has('terminal') && (
              <div
                className={activeTab === 'terminal' ? 'view-enter term-page-host' : 'term-page-host'}
                style={{ display: activeTab === 'terminal' ? 'flex' : 'none' }}
              >
                <TerminalView
                  isActive={activeTab === 'terminal'}
                  customCommands={settings.customTerminalCommands || []}
                  quickDirs={quickDirs}
                  launchRequest={terminalLaunchRequest}
                  onConsumeLaunchRequest={handleConsumeTerminalLaunchRequest}
                  onSaveCustomCommands={(customTerminalCommands) =>
                    handleSaveSettings({
                      ...settings,
                      customTerminalCommands,
                    })
                  }
                />
              </div>
            )}

            {visitedTabs.has('settings') && (
              <div
                className={activeTab === 'settings' ? 'view-enter' : undefined}
                style={{ display: activeTab === 'settings' ? 'block' : 'none' }}
              >
                <SettingsView
                  settings={settings}
                  isMac={isMac}
                  onSave={handleSaveSettings}
                />
              </div>
            )}
          </div>
        </div>
      </main>

      <CommandPaletteModal
        open={paletteOpen}
        isMac={isMac}
        settings={settings}
        quickDirs={quickDirs}
        terminalPresets={terminalPresets}
        pinnedCount={pinnedCount}
        onClose={() => setPaletteOpen(false)}
        onSelectTab={selectTab}
        onScreenshot={(mode, pin) => void handleScreenshot(mode, pin)}
        onPinClipboard={() => void handlePinClipboard()}
        onCloseAllPins={() => void handleCloseAllPins()}
        onRunQuickAction={(kind) => void handleRunQuickAction(kind)}
        onSwitchTheme={handleSwitchTheme}
        onTogglePet={() => void window.tidyApi.toggleDesktopPet()}
        onOpenInTerminal={handleOpenInTerminal}
      />
    </div>
  );
}
export default App;
