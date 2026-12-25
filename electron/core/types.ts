export type PlatformType = 'darwin' | 'win32' | 'linux';

export type DeleteMode = 'trash' | 'permanent';

export type RiskLevel = 'safe' | 'moderate' | 'caution';

export type CleanerCategory =
  | 'system'
  | 'browser'
  | 'developer'
  | 'downloads'
  | 'logs';

export interface MemoryStats {
  total: number;
  used: number;
  free: number;
  available: number;
  usagePercent: number;
  // Detailed breakdown (especially accurate on macOS via vm_stat)
  active?: number;
  wired?: number;
  compressed?: number;
  cached?: number;
}

export interface CpuStats {
  model: string;
  cores: number;
  usagePercent: number;
  loadAvg: number[];
}

export interface DiskVolume {
  mount: string;
  label: string;
  total: number;
  used: number;
  free: number;
  usagePercent: number;
  isSystem: boolean;
}

export interface SystemSnapshot {
  platform: PlatformType;
  hostname: string;
  osRelease: string;
  arch: string;
  uptimeSeconds: number;
  cpu: CpuStats;
  memory: MemoryStats;
  disks: DiskVolume[];
  timestamp: number;
}

export interface CleanerRule {
  id: string;
  name: string;
  description: string;
  category: CleanerCategory;
  risk: RiskLevel;
  platforms: PlatformType[];
  /** Paths relative to home or env-expanded absolute paths */
  paths: string[];
  /** If true, clean children inside the directory instead of removing the root directory itself */
  cleanContentsOnly?: boolean;
  /** Optional file extensions filter (e.g. ['.dmg', '.exe']) */
  extensions?: string[];
  /** Only match items older than N days */
  olderThanDays?: number;
}

export interface CleanableEntry {
  path: string;
  name: string;
  size: number;
  isDirectory: boolean;
  modifiedAt: number;
}

export interface CleanableRuleResult {
  ruleId: string;
  name: string;
  description: string;
  category: CleanerCategory;
  risk: RiskLevel;
  totalSize: number;
  itemCount: number;
  entries: CleanableEntry[];
  matchedRoots: string[];
}

export interface CleanScanSummary {
  totalSize: number;
  totalItems: number;
  rules: CleanableRuleResult[];
  scannedAt: number;
  durationMs: number;
}

export interface CleanExecutionResult {
  mode: DeleteMode;
  freedBytes: number;
  deletedCount: number;
  failed: Array<{ path: string; error: string }>;
  timestamp: number;
}

export interface CleanupHistoryEntry {
  id: string;
  timestamp: number;
  mode: DeleteMode;
  freedBytes: number;
  deletedCount: number;
  failedCount: number;
}

export interface CleanupHistorySummary {
  lifetimeFreedBytes: number;
  last30DaysFreedBytes: number;
  totalRuns: number;
  totalDeletedItems: number;
  recent: CleanupHistoryEntry[];
}

export interface DevJunkProjectItem {
  id: string;
  projectName: string;
  kind: 'node_modules' | '.next' | 'dist' | 'build' | 'target' | '__pycache__' | '.venv' | '.gradle';
  path: string;
  size: number;
  modifiedAt: number;
}

export interface FileNode {
  name: string;
  path: string;
  size: number;
  isDirectory: boolean;
  extension: string;
  category: FileCategory;
  modifiedAt: number;
  itemCount: number;
  children?: FileNode[];
}

export type FileCategory =
  | 'images'
  | 'videos'
  | 'audio'
  | 'documents'
  | 'archives'
  | 'installers'
  | 'code'
  | 'design'
  | 'other';

export interface CategoryStat {
  category: FileCategory;
  label: string;
  size: number;
  count: number;
  percent: number;
}

export interface AnalysisResult {
  rootPath: string;
  totalSize: number;
  totalFiles: number;
  totalFolders: number;
  tree: FileNode;
  topLargeFiles: FileNode[];
  categories: CategoryStat[];
  durationMs: number;
  truncated?: boolean;
}

export interface DuplicateFileEntry {
  path: string;
  name: string;
  dir: string;
  size: number;
  modifiedAt: number;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  wastedBytes: number;
  files: DuplicateFileEntry[];
}

export interface DuplicateScanResult {
  rootPath: string;
  totalGroups: number;
  totalDuplicateFiles: number;
  totalWastedBytes: number;
  groups: DuplicateGroup[];
  emptyFolders: string[];
  scannedFiles: number;
  durationMs: number;
}

export type OrganizeStrategy = 'by-type' | 'by-date' | 'by-type-date' | 'ai-smart';

export interface AIProviderConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  customPrompt?: string;
}

export interface AIConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  modelCount?: number;
}

export interface OrganizeRuleConfig {
  targetDir: string;
  strategy: OrganizeStrategy;
  dateFormat: 'YYYY' | 'YYYY-MM';
  ignoreHidden: boolean;
  skipActiveDownloads: boolean;
  includeSubfolders: boolean;
  customMappings?: Record<string, string>; // ext -> folderName
  aiConfig?: AIProviderConfig;
}

export interface OrganizeMoveItem {
  id: string;
  sourcePath: string;
  targetPath: string;
  fileName: string;
  newFileName: string;
  categoryFolder: string;
  size: number;
  reason: string;
  conflictResolved?: boolean;
}

export interface OrganizePlan {
  planId: string;
  targetDir: string;
  strategy: OrganizeStrategy;
  moves: OrganizeMoveItem[];
  skippedCount: number;
  categorySummary: Record<string, number>;
  usedAI: boolean;
  aiNote?: string;
  createdAt: number;
}

export interface OrganizeHistoryBatch {
  batchId: string;
  targetDir: string;
  strategy: OrganizeStrategy;
  timestamp: number;
  undone: boolean;
  moves: Array<{
    from: string;
    to: string;
    size: number;
  }>;
  createdDirs: string[];
}

export interface OrganizeApplyResult {
  batchId: string;
  movedCount: number;
  failed: Array<{ from: string; to: string; error: string }>;
}

export interface OrganizeUndoResult {
  batchId: string;
  restoredCount: number;
  removedEmptyDirs: number;
  failed: Array<{ from: string; to: string; error: string }>;
}

export interface WatchOrganizeConfig {
  enabled: boolean;
  targetDir: string;
  strategy: 'by-type' | 'by-date' | 'by-type-date';
  dateFormat: 'YYYY' | 'YYYY-MM';
  debounceSeconds: number;
}

export interface WatchStatus {
  running: boolean;
  targetDir: string;
  totalAutoMoved: number;
  lastRunAt: number | null;
  lastError: string | null;
}

export type PetSkin = 'cat' | 'orb' | 'pill';

export type ThemeMode = 'light' | 'dark' | 'dev' | 'system';

export type SurfaceStyle = 'frosted' | 'crystal' | 'solid';

export type AccentColor = 'ocean' | 'emerald' | 'amber' | 'graphite';

export interface AppSettings {
  minimizeToTray: boolean;
  showTrayStats: boolean;
  showDesktopPet: boolean;
  petSkin: PetSkin;
  petLocked: boolean;
  petOpacity: number;
  petSnapToEdge: boolean;
  petPosition?: { x: number; y: number };
  autoLaunch: boolean;
  deleteMode: DeleteMode;
  theme: ThemeMode;
  surfaceStyle?: SurfaceStyle;
  accentColor?: AccentColor;
  aiConfig: AIProviderConfig;
  watchConfig: WatchOrganizeConfig;
  whitelistPaths: string[];
  customCleanerRules: CleanerRule[];
  customTerminalCommands?: TerminalCommandPreset[];
  globalShortcutsEnabled?: boolean;
  screenshotDir?: string;
}

export interface QuickDirectory {
  id: string;
  label: string;
  path: string;
  exists: boolean;
}

export type SearchCategoryFilter = 'all' | 'folder' | FileCategory;

export type SearchSortBy = 'relevance' | 'size' | 'modified';

export interface FileSearchQuery {
  rootPath: string;
  keyword: string;
  category?: SearchCategoryFilter;
  minSizeBytes?: number;
  modifiedWithinDays?: number;
  includeHidden?: boolean;
  includeNodeModules?: boolean;
  sortBy?: SearchSortBy;
  maxResults?: number;
  useSpotlight?: boolean;
}

export interface FileSearchItem {
  name: string;
  path: string;
  parentDir: string;
  size: number;
  isDirectory: boolean;
  extension: string;
  category: FileCategory;
  modifiedAt: number;
  score: number;
}

export interface FileSearchResult {
  rootPath: string;
  keyword: string;
  engine: 'spotlight' | 'traversal';
  items: FileSearchItem[];
  totalMatched: number;
  scannedCount: number;
  truncated: boolean;
  durationMs: number;
}

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'unsupported';

export interface FilePreviewInfo {
  path: string;
  name: string;
  extension: string;
  size: number;
  modifiedAt: number;
  kind: PreviewKind;
  mediaUrl?: string;
  textContent?: string;
  truncated?: boolean;
  convertedFrom?: string;
  error?: string;
}

export interface ProcessInfo {
  pid: number;
  ppid?: number;
  name: string;
  appName: string;
  cpuPercent: number;
  memoryBytes: number;
  command: string;
  appPath?: string;
  iconDataUrl?: string;
  protected: boolean;
}

export interface AppProcessGroup {
  appName: string;
  processCount: number;
  totalCpuPercent: number;
  totalMemoryBytes: number;
  memoryPercentOfTotal: number;
  protected: boolean;
  appPath?: string;
  iconDataUrl?: string;
  pids: number[];
  processes: ProcessInfo[];
}

export interface ProcessSnapshot {
  totalProcesses: number;
  totalApps: number;
  apps: AppProcessGroup[];
  processes: ProcessInfo[];
  timestamp: number;
}

export interface TerminateProcessResult {
  success: boolean;
  terminatedCount: number;
  failed: Array<{ pid: number; error: string }>;
}

export type MediaScope = 'common-all' | 'common-no-photos' | 'home' | 'custom';

export type MediaTypeFilter = 'all' | 'image' | 'video';

export type MediaSortBy = 'newest' | 'oldest' | 'largest' | 'name' | 'ext';

export interface MediaScanQuery {
  scope: MediaScope;
  customDir?: string;
  mediaType?: MediaTypeFilter;
  minSizeBytes?: number;
  maxItems?: number;
}

export interface MediaItem {
  name: string;
  path: string;
  parentDir: string;
  sourceLabel: string;
  mediaType: 'image' | 'video';
  extension: string;
  size: number;
  modifiedAt: number;
  yearMonth: string; // YYYY-MM
}

export interface MediaScanResult {
  scope: MediaScope;
  scannedRoots: string[];
  items: MediaItem[];
  imageCount: number;
  imageBytes: number;
  videoCount: number;
  videoBytes: number;
  truncated: boolean;
  durationMs: number;
}

export interface ThumbnailCacheStats {
  totalBytes: number;
  fileCount: number;
}

export interface ThumbnailCachePruneResult {
  removedFiles: number;
  freedBytes: number;
}

export interface NetworkInterfaceInfo {
  name: string;
  ipv4?: string;
  ipv6?: string;
  mac?: string;
  netmask?: string;
  internal: boolean;
  familyCount: number;
}

export interface ProxyConfigInfo {
  enabled: boolean;
  httpProxy?: string;
  httpsProxy?: string;
  socksProxy?: string;
  pacUrl?: string;
  bypassList?: string[];
  source: 'env' | 'macos-scutil' | 'windows-winhttp' | 'windows-registry' | 'none';
}

export interface NetworkEnvironment {
  hostname: string;
  interfaces: NetworkInterfaceInfo[];
  dnsServers: string[];
  proxy: ProxyConfigInfo;
  defaultGateway?: string;
  capturedAt: number;
}

export interface NetworkConnectionItem {
  id: string;
  protocol: 'TCP' | 'UDP';
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number | null;
  state: string;
  pid: number | null;
  processName: string;
  protected: boolean;
}

export interface ActiveConnectionsSnapshot {
  connections: NetworkConnectionItem[];
  capturedAt: number;
  totalCount: number;
}

export interface ConnectivityProbeResult {
  id: string;
  name: string;
  host: string;
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  resolvedIp?: string;
  dnsMs?: number | null;
  error?: string;
}

export type DnsRecordType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS';

export interface DnsLookupResult {
  host: string;
  recordType: DnsRecordType;
  records: string[];
  elapsedMs: number;
  error?: string;
}

export interface TcpProbeResult {
  host: string;
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  resolvedIp?: string;
  error?: string;
}

export interface PingResult {
  host: string;
  reachable: boolean;
  transmitted: number;
  received: number;
  lossPercent: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  rawOutput: string;
  error?: string;
}

export type TerminalCommandCategory = 'system' | 'network' | 'dev' | 'process' | 'custom';

export interface TerminalCommandPreset {
  id: string;
  name: string;
  command: string;
  category: TerminalCommandCategory;
  builtin?: boolean;
}

export interface TerminalSessionInfo {
  sessionId: string;
  cwd: string;
  shell: string;
  running: boolean;
}

export interface TerminalOutputEvent {
  sessionId: string;
  stream: 'stdout' | 'stderr' | 'system';
  data: string;
  timestamp: number;
}

export interface TerminalExitEvent {
  sessionId: string;
  exitCode: number | null;
  signal: string | null;
  cwd: string;
  durationMs: number;
}

export interface TerminalCompleteResult {
  completedInput: string;
  matches: Array<{ name: string; isDirectory: boolean }>;
  replacedPrefix: string;
}

export type AppLeftoverCategory =
  | 'support'
  | 'cache'
  | 'preferences'
  | 'container'
  | 'logs'
  | 'state'
  | 'other';

export interface AppLeftoverItem {
  path: string;
  name: string;
  category: AppLeftoverCategory;
  sizeBytes: number;
  isDirectory: boolean;
}

export interface InstalledAppInfo {
  id: string;
  name: string;
  bundleId?: string;
  version?: string;
  appPath: string;
  sizeBytes: number;
  modifiedAt: number;
  iconDataUrl?: string;
  source: 'applications' | 'user-applications' | 'registry';
  isSystemProtected?: boolean;
  uninstallCommand?: string;
}

export interface AppLeftoverScanResult {
  appId: string;
  appPath: string;
  leftovers: AppLeftoverItem[];
  totalLeftoverBytes: number;
  durationMs: number;
}

export type StartupItemScope = 'user' | 'system';

export interface StartupItem {
  id: string;
  name: string;
  label: string;
  scope: StartupItemScope;
  sourcePath: string;
  programPath?: string;
  enabled: boolean;
  canToggle: boolean;
  canDelete: boolean;
}

export interface StartupToggleResult {
  ok: boolean;
  enabled: boolean;
  message?: string;
}

export type ScreenshotMode = 'area' | 'full' | 'window';

export interface ScreenshotOptions {
  mode: ScreenshotMode;
  pin?: boolean;
  hideMainWindow?: boolean;
}

export interface ScreenshotResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  copiedToClipboard?: boolean;
  pinnedId?: string;
  width?: number;
  height?: number;
  message?: string;
}

export type QuickActionKind =
  | 'copy-ip'
  | 'flush-dns'
  | 'toggle-hidden-files'
  | 'lock-screen'
  | 'open-screenshots-dir';

export interface QuickActionResult {
  ok: boolean;
  message: string;
  detail?: string;
}

export interface PinnedImageData {
  pinId: string;
  dataUrl: string;
  filePath?: string;
  naturalWidth: number;
  naturalHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  createdAt: number;
}
