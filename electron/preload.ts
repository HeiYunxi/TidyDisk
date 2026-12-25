import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AIConnectionTestResult,
  AIProviderConfig,
  ActiveConnectionsSnapshot,
  AnalysisResult,
  AppLeftoverScanResult,
  AppSettings,
  CleanExecutionResult,
  CleanScanSummary,
  CleanupHistorySummary,
  ConnectivityProbeResult,
  DeleteMode,
  DevJunkProjectItem,
  DnsLookupResult,
  DnsRecordType,
  DuplicateScanResult,
  FilePreviewInfo,
  FileSearchQuery,
  FileSearchResult,
  InstalledAppInfo,
  MediaScanQuery,
  MediaScanResult,
  NetworkEnvironment,
  OrganizeApplyResult,
  OrganizeHistoryBatch,
  OrganizePlan,
  OrganizeRuleConfig,
  OrganizeUndoResult,
  PingResult,
  PinnedImageData,
  ProcessSnapshot,
  QuickActionKind,
  QuickActionResult,
  QuickDirectory,
  ScreenshotOptions,
  ScreenshotResult,
  StartupItem,
  StartupToggleResult,
  SystemSnapshot,
  TcpProbeResult,
  TerminalCommandPreset,
  TerminalCompleteResult,
  TerminalExitEvent,
  TerminalOutputEvent,
  TerminalSessionInfo,
  TerminateProcessResult,
  ThumbnailCachePruneResult,
  ThumbnailCacheStats,
  WatchOrganizeConfig,
  WatchStatus,
} from './core/types';

export interface TidyApi {
  platform: NodeJS.Platform;
  getSystemSnapshot: () => Promise<SystemSnapshot>;
  getRunningProcesses: () => Promise<ProcessSnapshot>;
  terminateProcesses: (pids: number[], force?: boolean) => Promise<TerminateProcessResult>;
  getNetworkEnvironment: () => Promise<NetworkEnvironment>;
  getActiveConnections: () => Promise<ActiveConnectionsSnapshot>;
  runConnectivityCheck: () => Promise<ConnectivityProbeResult[]>;
  lookupDns: (host: string, recordType?: DnsRecordType) => Promise<DnsLookupResult>;
  probeTcpPort: (host: string, port: number, timeoutMs?: number) => Promise<TcpProbeResult>;
  pingHost: (host: string, count?: number) => Promise<PingResult>;
  terminalCreate: (initialCwd?: string) => Promise<TerminalSessionInfo>;
  terminalSetCwd: (sessionId: string, cwd: string) => Promise<TerminalSessionInfo>;
  terminalRun: (
    sessionId: string,
    command: string
  ) => Promise<{ ok: boolean; error?: string; cwd?: string }>;
  terminalStdin: (sessionId: string, data: string) => Promise<boolean>;
  terminalInterrupt: (sessionId: string) => Promise<boolean>;
  terminalClose: (sessionId: string) => Promise<void>;
  completeTerminalInput: (sessionId: string, input: string) => Promise<TerminalCompleteResult>;
  terminalGetPresets: () => Promise<TerminalCommandPreset[]>;
  getQuickDirectories: () => Promise<QuickDirectory[]>;
  scanCleanable: () => Promise<CleanScanSummary>;
  scanDevJunk: (rootDir: string) => Promise<DevJunkProjectItem[]>;
  executeCleanup: (paths: string[], mode: DeleteMode) => Promise<CleanExecutionResult>;
  getCleanupHistory: () => Promise<CleanupHistorySummary>;
  listInstalledApps: () => Promise<InstalledAppInfo[]>;
  scanAppLeftovers: (
    app: Pick<InstalledAppInfo, 'id' | 'name' | 'bundleId' | 'appPath'>
  ) => Promise<AppLeftoverScanResult>;
  listStartupItems: () => Promise<StartupItem[]>;
  toggleStartupItem: (item: StartupItem, enable: boolean) => Promise<StartupToggleResult>;
  analyzeDirectory: (rootPath: string) => Promise<AnalysisResult>;
  searchFiles: (query: FileSearchQuery) => Promise<FileSearchResult>;
  scanMedia: (query: MediaScanQuery) => Promise<MediaScanResult>;
  getFilePreview: (targetPath: string) => Promise<FilePreviewInfo>;
  getThumbnailCacheStats: () => Promise<ThumbnailCacheStats>;
  clearThumbnailCache: () => Promise<ThumbnailCachePruneResult>;
  scanDuplicates: (
    rootPath: string,
    options?: { minSizeBytes?: number; ignoreHidden?: boolean }
  ) => Promise<DuplicateScanResult>;
  createOrganizePlan: (config: OrganizeRuleConfig) => Promise<OrganizePlan>;
  applyOrganizePlan: (
    plan: OrganizePlan,
    selectedIds: string[] | null
  ) => Promise<OrganizeApplyResult>;
  getOrganizeHistory: () => Promise<OrganizeHistoryBatch[]>;
  undoOrganizeBatch: (batchId: string) => Promise<OrganizeUndoResult>;
  getWatcherStatus: () => Promise<WatchStatus>;
  updateWatcherConfig: (config: WatchOrganizeConfig) => Promise<WatchStatus>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  testAiConnection: (config: AIProviderConfig) => Promise<AIConnectionTestResult>;
  selectFolder: (defaultPath?: string) => Promise<string | null>;
  getPathForFile: (file: File) => string;
  resolveDirectory: (targetPath: string) => Promise<string | null>;
  showItemInFolder: (targetPath: string) => Promise<void>;
  openPath: (targetPath: string) => Promise<string>;
  openMainWindow: (tab?: string) => Promise<void>;
  toggleDesktopPet: (visible?: boolean) => Promise<boolean>;
  showPetContextMenu: () => Promise<void>;
  getPetPosition: () => Promise<{ x: number; y: number } | null>;
  setPetPosition: (x: number, y: number) => Promise<void>;
  snapPetToEdge: () => Promise<{ x: number; y: number } | null>;
  captureScreenshot: (options: ScreenshotOptions) => Promise<ScreenshotResult>;
  runQuickAction: (kind: QuickActionKind) => Promise<QuickActionResult>;
  pinImageFromFile: (
    filePath: string
  ) => Promise<{ ok: boolean; pinId?: string; width?: number; height?: number; message?: string }>;
  pinImageFromClipboard: () => Promise<{
    ok: boolean;
    pinId?: string;
    width?: number;
    height?: number;
    message?: string;
  }>;
  getPinnedImageData: (pinId: string) => Promise<PinnedImageData | null>;
  resizePinnedImage: (pinId: string, zoom: number) => Promise<{ ok: boolean; zoom: number }>;
  setPinnedImageOpacity: (pinId: string, opacity: number) => Promise<{ ok: boolean; opacity: number }>;
  copyPinnedImage: (pinId: string) => Promise<boolean>;
  savePinnedImageAs: (
    pinId: string
  ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
  closePinnedImage: (pinId: string) => Promise<boolean>;
  closeAllPinnedImages: () => Promise<number>;
  getPinnedImageCount: () => Promise<number>;
  showPinnedContextMenu: (pinId: string) => Promise<void>;
  onNavigate: (callback: (tab: string) => void) => () => void;
  onOpenCommandPalette: (callback: () => void) => () => void;
  onScreenshotDone: (callback: (result: ScreenshotResult) => void) => () => void;
  onPinCountChanged: (callback: (count: number) => void) => () => void;
  onSettingsChanged: (callback: (settings: AppSettings) => void) => () => void;
  onWatcherStatus: (callback: (status: WatchStatus) => void) => () => void;
  onSystemSnapshot: (callback: (snap: SystemSnapshot) => void) => () => void;
  onTerminalOutput: (callback: (event: TerminalOutputEvent) => void) => () => void;
  onTerminalExit: (callback: (event: TerminalExitEvent) => void) => () => void;
}

const tidyApi: TidyApi = {
  platform: process.platform,
  getSystemSnapshot: () => ipcRenderer.invoke('system:snapshot'),
  getRunningProcesses: () => ipcRenderer.invoke('process:list'),
  terminateProcesses: (pids, force) => ipcRenderer.invoke('process:terminate', pids, force),
  getNetworkEnvironment: () => ipcRenderer.invoke('network:env'),
  getActiveConnections: () => ipcRenderer.invoke('network:connections'),
  runConnectivityCheck: () => ipcRenderer.invoke('network:check'),
  lookupDns: (host, recordType) => ipcRenderer.invoke('network:dns', host, recordType),
  probeTcpPort: (host, port, timeoutMs) => ipcRenderer.invoke('network:tcp', host, port, timeoutMs),
  pingHost: (host, count) => ipcRenderer.invoke('network:ping', host, count),
  terminalCreate: (initialCwd) => ipcRenderer.invoke('terminal:create', initialCwd),
  terminalSetCwd: (sessionId, cwd) => ipcRenderer.invoke('terminal:setCwd', sessionId, cwd),
  terminalRun: (sessionId, command) => ipcRenderer.invoke('terminal:run', sessionId, command),
  terminalStdin: (sessionId, data) => ipcRenderer.invoke('terminal:stdin', sessionId, data),
  terminalInterrupt: (sessionId) => ipcRenderer.invoke('terminal:interrupt', sessionId),
  terminalClose: (sessionId) => ipcRenderer.invoke('terminal:close', sessionId),
  completeTerminalInput: (sessionId, input) =>
    ipcRenderer.invoke('terminal:complete', sessionId, input),
  terminalGetPresets: () => ipcRenderer.invoke('terminal:presets'),
  getQuickDirectories: () => ipcRenderer.invoke('system:quickDirs'),
  scanCleanable: () => ipcRenderer.invoke('cleaner:scan'),
  scanDevJunk: (rootDir) => ipcRenderer.invoke('cleaner:scanDevJunk', rootDir),
  executeCleanup: (paths, mode) => ipcRenderer.invoke('cleaner:execute', paths, mode),
  getCleanupHistory: () => ipcRenderer.invoke('cleaner:history'),
  listInstalledApps: () => ipcRenderer.invoke('apps:list'),
  scanAppLeftovers: (app) => ipcRenderer.invoke('apps:leftovers', app),
  listStartupItems: () => ipcRenderer.invoke('apps:startupList'),
  toggleStartupItem: (item, enable) => ipcRenderer.invoke('apps:startupToggle', item, enable),
  analyzeDirectory: (rootPath) => ipcRenderer.invoke('analyzer:scan', rootPath),
  searchFiles: (query) => ipcRenderer.invoke('search:files', query),
  scanMedia: (query) => ipcRenderer.invoke('media:scan', query),
  getFilePreview: (targetPath) => ipcRenderer.invoke('preview:get', targetPath),
  getThumbnailCacheStats: () => ipcRenderer.invoke('cache:stats'),
  clearThumbnailCache: () => ipcRenderer.invoke('cache:clear'),
  scanDuplicates: (rootPath, options) =>
    ipcRenderer.invoke('duplicates:scan', rootPath, options),
  createOrganizePlan: (config) => ipcRenderer.invoke('organizer:plan', config),
  applyOrganizePlan: (plan, selectedIds) =>
    ipcRenderer.invoke('organizer:apply', plan, selectedIds),
  getOrganizeHistory: () => ipcRenderer.invoke('organizer:history'),
  undoOrganizeBatch: (batchId) => ipcRenderer.invoke('organizer:undo', batchId),
  getWatcherStatus: () => ipcRenderer.invoke('watcher:status'),
  updateWatcherConfig: (config) => ipcRenderer.invoke('watcher:update', config),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  testAiConnection: (config) => ipcRenderer.invoke('ai:testConnection', config),
  selectFolder: (defaultPath) => ipcRenderer.invoke('dialog:selectFolder', defaultPath),
  getPathForFile: (file) => {
    try {
      const resolved = webUtils.getPathForFile(file);
      if (resolved) return resolved;
    } catch {
      // Fallback for legacy environments
    }
    return (file as File & { path?: string }).path || '';
  },
  resolveDirectory: (targetPath) => ipcRenderer.invoke('fs:resolveDirectory', targetPath),
  showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showInFolder', targetPath),
  openPath: (targetPath) => ipcRenderer.invoke('shell:openPath', targetPath),
  openMainWindow: (tab) => ipcRenderer.invoke('pet:openMain', tab),
  toggleDesktopPet: (visible) => ipcRenderer.invoke('pet:toggle', visible),
  showPetContextMenu: () => ipcRenderer.invoke('pet:contextMenu'),
  getPetPosition: () => ipcRenderer.invoke('pet:getPosition'),
  setPetPosition: (x, y) => ipcRenderer.invoke('pet:setPosition', x, y),
  snapPetToEdge: () => ipcRenderer.invoke('pet:snapToEdge'),
  captureScreenshot: (options) => ipcRenderer.invoke('quickAction:screenshot', options),
  runQuickAction: (kind) => ipcRenderer.invoke('quickAction:run', kind),
  pinImageFromFile: (filePath) => ipcRenderer.invoke('pin:fromFile', filePath),
  pinImageFromClipboard: () => ipcRenderer.invoke('pin:fromClipboard'),
  getPinnedImageData: (pinId) => ipcRenderer.invoke('pin:getData', pinId),
  resizePinnedImage: (pinId, zoom) => ipcRenderer.invoke('pin:resize', pinId, zoom),
  setPinnedImageOpacity: (pinId, opacity) => ipcRenderer.invoke('pin:setOpacity', pinId, opacity),
  copyPinnedImage: (pinId) => ipcRenderer.invoke('pin:copy', pinId),
  savePinnedImageAs: (pinId) => ipcRenderer.invoke('pin:saveAs', pinId),
  closePinnedImage: (pinId) => ipcRenderer.invoke('pin:close', pinId),
  closeAllPinnedImages: () => ipcRenderer.invoke('pin:closeAll'),
  getPinnedImageCount: () => ipcRenderer.invoke('pin:count'),
  showPinnedContextMenu: (pinId) => ipcRenderer.invoke('pin:contextMenu', pinId),
  onNavigate: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, tab: string) => callback(tab);
    ipcRenderer.on('app:navigate', handler);
    return () => ipcRenderer.removeListener('app:navigate', handler);
  },
  onOpenCommandPalette: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('app:openCommandPalette', handler);
    return () => ipcRenderer.removeListener('app:openCommandPalette', handler);
  },
  onScreenshotDone: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, res: ScreenshotResult) => callback(res);
    ipcRenderer.on('quickAction:screenshotDone', handler);
    return () => ipcRenderer.removeListener('quickAction:screenshotDone', handler);
  },
  onPinCountChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, count: number) => callback(count);
    ipcRenderer.on('pin:countChanged', handler);
    return () => ipcRenderer.removeListener('pin:countChanged', handler);
  },
  onSettingsChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, next: AppSettings) => callback(next);
    ipcRenderer.on('settings:updated', handler);
    return () => ipcRenderer.removeListener('settings:updated', handler);
  },
  onWatcherStatus: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, status: WatchStatus) => callback(status);
    ipcRenderer.on('watcher:status', handler);
    return () => ipcRenderer.removeListener('watcher:status', handler);
  },
  onSystemSnapshot: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, snap: SystemSnapshot) => callback(snap);
    ipcRenderer.on('system:snapshot', handler);
    return () => ipcRenderer.removeListener('system:snapshot', handler);
  },
  onTerminalOutput: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: TerminalOutputEvent) => callback(ev);
    ipcRenderer.on('terminal:output', handler);
    return () => ipcRenderer.removeListener('terminal:output', handler);
  },
  onTerminalExit: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: TerminalExitEvent) => callback(ev);
    ipcRenderer.on('terminal:exit', handler);
    return () => ipcRenderer.removeListener('terminal:exit', handler);
  },
};

contextBridge.exposeInMainWorld('tidyApi', tidyApi);
