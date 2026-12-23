import React, { useCallback, useEffect, useState } from 'react';
import { Cat, Moon, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import type {
  AppSettings,
  DeleteMode,
  QuickDirectory,
  SystemSnapshot,
} from './types/electron';
import { NavTab, Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { SearchView } from './components/SearchView';
import { MediaGalleryView } from './components/MediaGalleryView';
import { CleanerView } from './components/CleanerView';
import { AnalyzerView } from './components/AnalyzerView';
import { DuplicatesView } from './components/DuplicatesView';
import { OrganizerView } from './components/OrganizerView';
import { NetworkView } from './components/NetworkView';
import { SettingsView } from './components/SettingsView';

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: '系统实时监控与概览',
  search: '快速查找本地文件',
  media: '画廊（跨目录图片与视频）',
  cleaner: '可清理文件与构建垃圾扫描',
  analyzer: '磁盘空间占用与大文件分析',
  duplicates: '重复文件查重与空目录清理',
  organizer: '文件智能整理（预览 & 一键撤销）',
  network: '网络诊断、连接抓取与端口工具',
  settings: '应用设置与 AI 接口配置',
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
};

export function App() {
  const isMac = window.tidyApi?.platform === 'darwin';

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [visitedTabs, setVisitedTabs] = useState<Set<NavTab>>(() => new Set<NavTab>(['dashboard']));
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [quickDirs, setQuickDirs] = useState<QuickDirectory[]>([]);
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [analyzerTarget, setAnalyzerTarget] = useState<string>('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });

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

    const unsubscribe = window.tidyApi.onNavigate((tab) => {
      if (tab in TAB_TITLES) {
        selectTab(tab as NavTab);
      }
    });

    const unsubSettings = window.tidyApi.onSettingsChanged((next) => {
      setSettings(next);
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        selectTab('search');
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      unsubSnapshot();
      unsubscribe();
      unsubSettings();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [applySnapshot, fetchSnapshot, selectTab]);

  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      settings.theme === 'dark' ? 'dark' : 'light'
    );
  }, [settings.theme]);

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await window.tidyApi.saveSettings(next);
    setSettings(saved);
  };

  const handleDeleteModeChange = (mode: DeleteMode) => {
    void handleSaveSettings({ ...settings, deleteMode: mode });
  };

  const toggleTheme = () => {
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    void handleSaveSettings({ ...settings, theme: nextTheme });
  };

  const handleAnalyzeFromDashboard = (mount: string) => {
    const fallbackHome = quickDirs.find((d) => d.id === 'home')?.path || mount;
    setAnalyzerTarget(mount || fallbackHome);
    selectTab('analyzer');
  };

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
          <div className="topbar-title">{TAB_TITLES[activeTab]}</div>

          <div className="topbar-actions no-drag">
            <button
              className={`btn btn-sm ${settings.showDesktopPet ? 'btn-primary' : ''}`}
              title="开启/隐藏桌面悬浮监控桌宠"
              onClick={() => void window.tidyApi.toggleDesktopPet()}
            >
              <Cat size={14} />
              <span>{settings.showDesktopPet ? '桌宠监控中' : '开启桌宠'}</span>
            </button>

            <span
              className={`badge ${
                settings.deleteMode === 'permanent' ? 'badge-caution' : 'badge-safe'
              }`}
              title="点击前往设置修改默认清理安全模式"
              style={{ cursor: 'pointer' }}
              onClick={() => selectTab('settings')}
            >
              {settings.deleteMode === 'permanent' ? (
                <>
                  <ShieldAlert size={13} /> 彻底删除模式
                </>
              ) : (
                <>
                  <ShieldCheck size={13} /> 废纸篓安全模式
                </>
              )}
            </span>

            <button
              className="btn btn-ghost btn-icon"
              title="切换深色/明亮主题"
              onClick={toggleTheme}
            >
              {settings.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </header>

        <div className="content-scroll">
          {visitedTabs.has('dashboard') && (
            <div style={{ display: activeTab === 'dashboard' ? 'block' : 'none' }}>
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
            <div style={{ display: activeTab === 'search' ? 'block' : 'none' }}>
              <SearchView
                quickDirs={quickDirs}
                deleteMode={settings.deleteMode}
                onCleaned={() => void fetchSnapshot()}
              />
            </div>
          )}

          {visitedTabs.has('media') && (
            <div style={{ display: activeTab === 'media' ? 'block' : 'none' }}>
              <MediaGalleryView
                deleteMode={settings.deleteMode}
                onCleaned={() => void fetchSnapshot()}
              />
            </div>
          )}

          {visitedTabs.has('cleaner') && (
            <div style={{ display: activeTab === 'cleaner' ? 'block' : 'none' }}>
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

          {visitedTabs.has('analyzer') && (
            <div style={{ display: activeTab === 'analyzer' ? 'block' : 'none' }}>
              <AnalyzerView
                initialPath={analyzerTarget}
                quickDirs={quickDirs}
                deleteMode={settings.deleteMode}
                onCleaned={() => void fetchSnapshot()}
              />
            </div>
          )}

          {visitedTabs.has('duplicates') && (
            <div style={{ display: activeTab === 'duplicates' ? 'block' : 'none' }}>
              <DuplicatesView
                quickDirs={quickDirs}
                deleteMode={settings.deleteMode}
                onCleaned={() => void fetchSnapshot()}
              />
            </div>
          )}

          {visitedTabs.has('organizer') && (
            <div style={{ display: activeTab === 'organizer' ? 'block' : 'none' }}>
              <OrganizerView
                quickDirs={quickDirs}
                aiConfig={settings.aiConfig}
                watchConfig={settings.watchConfig}
                onOpenSettings={() => selectTab('settings')}
              />
            </div>
          )}

          {visitedTabs.has('network') && (
            <div style={{ display: activeTab === 'network' ? 'block' : 'none' }}>
              <NetworkView isActive={activeTab === 'network'} />
            </div>
          )}

          {visitedTabs.has('settings') && (
            <div style={{ display: activeTab === 'settings' ? 'block' : 'none' }}>
              <SettingsView
                settings={settings}
                isMac={isMac}
                onSave={handleSaveSettings}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
export default App;
