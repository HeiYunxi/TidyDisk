import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import zlib from 'zlib';
import { getQuickDirectories } from './core/platform';
import { getSystemSnapshot } from './core/systemMonitor';
import { getRunningProcesses, terminateProcesses } from './core/processMonitor';
import { resolveAppIconDataUrl } from './core/appIconService';
import {
  getActiveConnections,
  getNetworkEnvironment,
  lookupDns,
  pingHost,
  probeTcpPort,
  runConnectivityCheck,
} from './core/networkService';
import { executeCleanup, scanCleanableFiles, scanDevJunkInDirectory } from './core/cleanerService';
import { CLEANER_RULES } from './core/cleanerRules';
import { CleanupHistoryStore } from './core/cleanupHistoryStore';
import { analyzeDirectory } from './core/analyzerService';
import { searchFiles } from './core/searchService';
import { scanMedia } from './core/mediaService';
import {
  clearThumbnailCache,
  getFilePreview,
  getThumbnailCacheStats,
  getThumbnailFile,
  pruneThumbnailCache,
} from './core/previewService';
import { scanDuplicatesAndEmptyFolders } from './core/duplicateService';
import {
  applyOrganizePlan,
  createOrganizePlan,
  OrganizeHistoryStore,
  undoOrganizeBatch,
} from './core/organizerService';
import { DEFAULT_SETTINGS, SettingsStore } from './core/settingsStore';
import { DirectoryWatcherService } from './core/watcherService';
import { getDefaultTerminalPresets, TerminalService } from './core/terminalService';
import {
  scanAppLeftovers,
  scanInstalledApps,
  scanStartupItems,
  toggleStartupItem,
} from './core/appManagerService';
import {
  buildScreenshotFileName,
  captureMacScreenshot,
  captureWindowsFullScreenshot,
  computePinnedWindowBounds,
  computeScaledPinSize,
  resolveScreenshotDir,
  runSystemQuickAction,
} from './core/quickActionService';
import {
  AIConnectionTestResult,
  AIProviderConfig,
  AppSettings,
  DeleteMode,
  DnsRecordType,
  FileSearchQuery,
  InstalledAppInfo,
  MediaScanQuery,
  OrganizePlan,
  OrganizeRuleConfig,
  PetSkin,
  PinnedImageData,
  QuickActionKind,
  ScreenshotOptions,
  ScreenshotResult,
  StartupItem,
  SystemSnapshot,
  WatchOrganizeConfig,
  WatchStatus,
} from './core/types';

let mainWindow: BrowserWindow | null = null;
let petWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let telemetryTimer: NodeJS.Timeout | null = null;
let currentTelemetryIntervalMs = 0;
let telemetryInFlight = false;
let lastSnapshot: SystemSnapshot | null = null;
let petMoveTimer: NodeJS.Timeout | null = null;
let isQuitting = false;
let currentSettings: AppSettings = { ...DEFAULT_SETTINGS };
let lastWatcherStatusKey = '';
let screenshotInProgress = false;
let pinIdSeq = 0;

interface PinnedWindowEntry {
  win: BrowserWindow;
  data: PinnedImageData;
  baseWidth: number;
  baseHeight: number;
  zoom: number;
  opacity: number;
}

const pinnedWindows = new Map<string, PinnedWindowEntry>();

let historyStore: OrganizeHistoryStore;
let cleanupHistoryStore: CleanupHistoryStore;
let settingsStore: SettingsStore;
let watcherService: DirectoryWatcherService;
let terminalService: TerminalService;

const PET_SNAP_THRESHOLD = 24;
const PET_EDGE_MARGIN = 6;

function getPetWindowSize(skin: PetSkin): { width: number; height: number } {
  if (skin === 'pill') {
    return { width: 228, height: 132 };
  }
  return { width: 228, height: 240 };
}

function clampPetPositionToWorkArea(
  x: number,
  y: number,
  width: number,
  height: number,
  snap: boolean
): { x: number; y: number } {
  const display =
    screen.getDisplayMatching({
      x: Math.round(x),
      y: Math.round(y),
      width,
      height,
    }) || screen.getPrimaryDisplay();
  const area = display.workArea;

  const minX = area.x + PET_EDGE_MARGIN;
  const maxX = Math.max(minX, area.x + area.width - width - PET_EDGE_MARGIN);
  const minY = area.y + PET_EDGE_MARGIN;
  const maxY = Math.max(minY, area.y + area.height - height - PET_EDGE_MARGIN);

  let nextX = Math.min(maxX, Math.max(minX, x));
  let nextY = Math.min(maxY, Math.max(minY, y));

  if (snap) {
    if (nextX - area.x <= PET_SNAP_THRESHOLD) {
      nextX = minX;
    } else if (area.x + area.width - (nextX + width) <= PET_SNAP_THRESHOLD) {
      nextX = maxX;
    }

    if (nextY - area.y <= PET_SNAP_THRESHOLD) {
      nextY = minY;
    } else if (area.y + area.height - (nextY + height) <= PET_SNAP_THRESHOLD) {
      nextY = maxY;
    }
  }

  return { x: Math.round(nextX), y: Math.round(nextY) };
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'tidydisk-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 3 ? 1 : 0)} ${units[i]}`;
}

/**
 * Generates a crisp 18x18 RGBA PNG tray icon programmatically.
 */
function createTrayNativeImage(): Electron.NativeImage {
  const size = 18;
  const raw = Buffer.alloc(size * (size * 4 + 1));

  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = 7.4;
  const innerR = 4.2;
  const dotR = 1.7;

  const isMac = process.platform === 'darwin';
  const color = isMac ? [24, 24, 27] : [37, 99, 235];

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const onRing = dist <= outerR && dist >= innerR;
      const onDot = dist <= dotR;
      const inNotch = dx > 1.5 && dy < -1.5 && dist > innerR;
      const visible = (onRing && !inNotch) || onDot;

      const idx = rowStart + 1 + x * 4;
      if (visible) {
        raw[idx] = color[0];
        raw[idx + 1] = color[1];
        raw[idx + 2] = color[2];
        raw[idx + 3] = 255;
      } else {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
      }
    }
  }

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }

  function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);

  const img = nativeImage.createFromBuffer(png);
  if (isMac) {
    img.setTemplateImage(true);
  }
  return img;
}

function applyAutoLaunchSetting(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: currentSettings.minimizeToTray,
    });
  } catch {
    // Safe fallback when running unpacked/dev or unsupported platform
  }
}

function broadcastSettings(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings:updated', currentSettings);
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('settings:updated', currentSettings);
  }
}

function broadcastWatcherStatus(status?: WatchStatus): void {
  const payload = status ?? watcherService?.getStatus();
  if (!payload) return;
  const key = JSON.stringify(payload);
  if (key === lastWatcherStatusKey) return;
  lastWatcherStatusKey = key;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('watcher:status', payload);
  }
}

function showAndFocusWindow(navigateTab?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (navigateTab) {
    mainWindow.webContents.send('app:navigate', navigateTab);
  }
}

function openCommandPaletteInMain(): void {
  const wasCreated = !mainWindow || mainWindow.isDestroyed();
  showAndFocusWindow();
  if (!mainWindow) return;
  const trigger = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:openCommandPalette');
    }
  };
  if (wasCreated) {
    mainWindow.webContents.once('did-finish-load', trigger);
  } else {
    trigger();
  }
}

function pinWindowOnTop(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setAlwaysOnTop(true, 'screen-saver', 1);
  } else {
    win.setAlwaysOnTop(true, 'screen-saver');
  }
}

function broadcastPinCount(): void {
  const count = pinnedWindows.size;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pin:countChanged', count);
  }
}

function createPinnedImageWindow(
  image: Electron.NativeImage,
  filePath?: string
): { ok: boolean; pinId?: string; width?: number; height?: number; message?: string } {
  if (!image || image.isEmpty()) {
    return { ok: false, message: '图片数据为空，无法悬浮贴图' };
  }

  const size = image.getSize();
  const naturalWidth = Math.max(1, size.width);
  const naturalHeight = Math.max(1, size.height);

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const bounds = computePinnedWindowBounds(
    naturalWidth,
    naturalHeight,
    display.workArea,
    display.scaleFactor || 1,
    pinnedWindows.size
  );

  const pinId = `pin-${Date.now()}-${++pinIdSeq}`;
  const dataUrl = image.toDataURL();

  const pinData: PinnedImageData = {
    pinId,
    dataUrl,
    filePath,
    naturalWidth,
    naturalHeight,
    logicalWidth: bounds.logicalWidth,
    logicalHeight: bounds.logicalHeight,
    createdAt: Date.now(),
  };

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    backgroundColor: '#0b1220',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  pinWindowOnTop(win);

  const entry: PinnedWindowEntry = {
    win,
    data: pinData,
    baseWidth: bounds.logicalWidth,
    baseHeight: bounds.logicalHeight,
    zoom: 1,
    opacity: 1,
  };
  pinnedWindows.set(pinId, entry);

  win.on('closed', () => {
    pinnedWindows.delete(pinId);
    broadcastPinCount();
    refreshTrayUI();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(`${devServerUrl}#pin=${encodeURIComponent(pinId)}`);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      hash: `pin=${encodeURIComponent(pinId)}`,
    });
  }

  broadcastPinCount();
  refreshTrayUI();
  return { ok: true, pinId, width: naturalWidth, height: naturalHeight };
}

function pinImageFromFile(filePath: string): {
  ok: boolean;
  pinId?: string;
  width?: number;
  height?: number;
  message?: string;
} {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, message: '图片文件不存在' };
    }
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) {
      return { ok: false, message: '无法读取该图片文件' };
    }
    return createPinnedImageWindow(img, filePath);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function pinImageFromClipboard(): {
  ok: boolean;
  pinId?: string;
  width?: number;
  height?: number;
  message?: string;
} {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) {
      return { ok: false, message: '剪贴板中当前没有图片' };
    }
    return createPinnedImageWindow(img);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function closePinWindow(pinId: string): boolean {
  const entry = pinnedWindows.get(pinId);
  if (!entry) return false;
  if (!entry.win.isDestroyed()) {
    entry.win.close();
  }
  pinnedWindows.delete(pinId);
  broadcastPinCount();
  refreshTrayUI();
  return true;
}

function closeAllPinWindows(): number {
  const count = pinnedWindows.size;
  for (const entry of Array.from(pinnedWindows.values())) {
    if (!entry.win.isDestroyed()) {
      entry.win.close();
    }
  }
  pinnedWindows.clear();
  broadcastPinCount();
  refreshTrayUI();
  return count;
}

function resizePinWindow(pinId: string, nextZoom: number): { ok: boolean; zoom: number } {
  const entry = pinnedWindows.get(pinId);
  if (!entry || entry.win.isDestroyed()) return { ok: false, zoom: 1 };
  const bounds = entry.win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const scaled = computeScaledPinSize(entry.baseWidth, entry.baseHeight, nextZoom, display.workArea);
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const newX = Math.max(
    display.workArea.x,
    Math.min(display.workArea.x + display.workArea.width - scaled.width, Math.round(centerX - scaled.width / 2))
  );
  const newY = Math.max(
    display.workArea.y,
    Math.min(display.workArea.y + display.workArea.height - scaled.height, Math.round(centerY - scaled.height / 2))
  );
  entry.zoom = scaled.zoom;
  entry.win.setBounds({ x: newX, y: newY, width: scaled.width, height: scaled.height });
  return { ok: true, zoom: scaled.zoom };
}

function setPinWindowOpacity(pinId: string, opacity: number): { ok: boolean; opacity: number } {
  const entry = pinnedWindows.get(pinId);
  if (!entry || entry.win.isDestroyed()) return { ok: false, opacity: 1 };
  const clamped = Math.min(1, Math.max(0.25, Math.round(opacity * 100) / 100));
  entry.opacity = clamped;
  entry.win.setOpacity(clamped);
  return { ok: true, opacity: clamped };
}

function copyPinImageToClipboard(pinId: string): boolean {
  const entry = pinnedWindows.get(pinId);
  if (!entry) return false;
  const img = nativeImage.createFromDataURL(entry.data.dataUrl);
  if (img.isEmpty()) return false;
  clipboard.writeImage(img);
  return true;
}

async function savePinImageAsFile(pinId: string): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }> {
  const entry = pinnedWindows.get(pinId);
  if (!entry) return { ok: false };
  const defaultDir = resolveScreenshotDir(currentSettings.screenshotDir);
  await fs.promises.mkdir(defaultDir, { recursive: true }).catch(() => undefined);
  const defaultPath = entry.data.filePath || path.join(defaultDir, buildScreenshotFileName('area'));
  const result = await dialog.showSaveDialog(entry.win.isDestroyed() ? undefined! : entry.win, {
    title: '保存悬浮截图',
    defaultPath,
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  });
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  const img = nativeImage.createFromDataURL(entry.data.dataUrl);
  await fs.promises.writeFile(result.filePath, img.toPNG());
  entry.data.filePath = result.filePath;
  return { ok: true, filePath: result.filePath };
}

async function waitForWindowsClipboardImage(
  previousPng: Buffer,
  timeoutMs = 25_000
): Promise<Electron.NativeImage | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 350));
    const current = clipboard.readImage();
    if (!current.isEmpty()) {
      const png = current.toPNG();
      if (png.length > 64 && !png.equals(previousPng)) {
        return current;
      }
    }
  }
  return null;
}

async function performScreenshot(options: ScreenshotOptions): Promise<ScreenshotResult> {
  if (screenshotInProgress) {
    return { ok: false, message: '已有截图正在进行中' };
  }
  screenshotInProgress = true;
  const mode = options.mode || 'area';
  const shouldHideMain =
    Boolean(options.hideMainWindow) &&
    Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());

  try {
    if (shouldHideMain && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
      await new Promise((r) => setTimeout(r, 200));
    }

    const dir = resolveScreenshotDir(currentSettings.screenshotDir);
    const outputPath = path.join(dir, buildScreenshotFileName(mode));
    await fs.promises.mkdir(dir, { recursive: true });

    let capturedImage: Electron.NativeImage | null = null;

    if (process.platform === 'darwin') {
      const res = await captureMacScreenshot(mode, outputPath);
      if (!res.ok) {
        return { ok: false, canceled: res.canceled, message: res.message || '已取消截图' };
      }
      capturedImage = nativeImage.createFromPath(outputPath);
    } else if (process.platform === 'win32') {
      if (mode === 'full') {
        const res = await captureWindowsFullScreenshot(outputPath);
        if (!res.ok) {
          return { ok: false, message: res.message || '全屏截图失败' };
        }
        capturedImage = nativeImage.createFromPath(outputPath);
      } else {
        const prevImg = clipboard.readImage();
        const prevPng = prevImg.isEmpty() ? Buffer.alloc(0) : prevImg.toPNG();
        await shell.openExternal('ms-screenclip:');
        const nextImg = await waitForWindowsClipboardImage(prevPng, 25_000);
        if (!nextImg) {
          return { ok: false, canceled: true, message: '未捕获到新截图' };
        }
        await fs.promises.writeFile(outputPath, nextImg.toPNG());
        capturedImage = nextImg;
      }
    } else {
      return { ok: false, message: '当前操作系统暂不支持内置截图' };
    }

    if (!capturedImage || capturedImage.isEmpty()) {
      return { ok: false, message: '截图读取失败' };
    }

    clipboard.writeImage(capturedImage);
    const imgSize = capturedImage.getSize();
    let pinnedId: string | undefined;

    if (options.pin) {
      const pinRes = createPinnedImageWindow(capturedImage, outputPath);
      if (pinRes.ok) {
        pinnedId = pinRes.pinId;
      }
    }

    const finalResult: ScreenshotResult = {
      ok: true,
      filePath: outputPath,
      copiedToClipboard: true,
      pinnedId,
      width: imgSize.width,
      height: imgSize.height,
      message: options.pin
        ? '已截图并悬浮贴图（同时复制到剪贴板）'
        : '截图已保存并复制到剪贴板',
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('quickAction:screenshotDone', finalResult);
    }

    return finalResult;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  } finally {
    screenshotInProgress = false;
    if (shouldHideMain && !options.pin && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  }
}

function syncGlobalShortcuts(): void {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore when app is not ready
  }
  if (currentSettings.globalShortcutsEnabled === false) return;

  const tryRegister = (accelerator: string, handler: () => void) => {
    try {
      globalShortcut.register(accelerator, handler);
    } catch {
      // Ignore conflict with another app silently
    }
  };

  tryRegister('CommandOrControl+Alt+P', () => {
    openCommandPaletteInMain();
  });

  tryRegister('CommandOrControl+Alt+S', () => {
    const focused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());
    void performScreenshot({ mode: 'area', pin: false, hideMainWindow: focused });
  });

  tryRegister('CommandOrControl+Alt+F', () => {
    const focused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());
    void performScreenshot({ mode: 'area', pin: true, hideMainWindow: focused });
  });

  tryRegister('CommandOrControl+Alt+V', () => {
    pinImageFromClipboard();
  });
}

function getValidPetPosition(skin: PetSkin = currentSettings.petSkin): { x: number; y: number } {
  const { width, height } = getPetWindowSize(skin);
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const saved = currentSettings.petPosition;

  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    // Check if saved position is visible on any connected display
    const displays = screen.getAllDisplays();
    const visible = displays.some((d) => {
      const b = d.workArea;
      return (
        saved.x >= b.x - 40 &&
        saved.x <= b.x + b.width - 60 &&
        saved.y >= b.y - 20 &&
        saved.y <= b.y + b.height - 60
      );
    });
    if (visible) {
      return clampPetPositionToWorkArea(saved.x, saved.y, width, height, false);
    }
  }

  // Default to bottom-right corner with clean margin
  return {
    x: area.x + area.width - width - 28,
    y: area.y + area.height - height - 28,
  };
}

function resizePetWindowForSkin(skin: PetSkin): void {
  if (!petWindow || petWindow.isDestroyed()) return;
  const { width, height } = getPetWindowSize(skin);
  const bounds = petWindow.getBounds();
  if (bounds.width === width && bounds.height === height) return;

  // Keep bottom-center anchor stable when switching between cat/orb and pill
  const anchorX = bounds.x + Math.round((bounds.width - width) / 2);
  const anchorY = bounds.y + (bounds.height - height);
  const clamped = clampPetPositionToWorkArea(
    anchorX,
    anchorY,
    width,
    height,
    currentSettings.petSnapToEdge
  );
  petWindow.setBounds({ x: clamped.x, y: clamped.y, width, height }, false);
  currentSettings = { ...currentSettings, petPosition: clamped };
}

function pinPetOnTop(): void {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (process.platform === 'darwin') {
    petWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    petWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  } else {
    petWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  }
}

function createPetWindow(): void {
  if (petWindow && !petWindow.isDestroyed()) {
    pinPetOnTop();
    petWindow.showInactive();
    return;
  }

  const { width: petWidth, height: petHeight } = getPetWindowSize(currentSettings.petSkin);
  const pos = getValidPetPosition(currentSettings.petSkin);

  petWindow = new BrowserWindow({
    width: petWidth,
    height: petHeight,
    x: pos.x,
    y: pos.y,
    type: process.platform === 'darwin' ? 'panel' : undefined,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  pinPetOnTop();

  petWindow.once('ready-to-show', () => {
    if (currentSettings.showDesktopPet) {
      pinPetOnTop();
      petWindow?.showInactive();
    }
  });

  petWindow.on('show', () => {
    pinPetOnTop();
    rescheduleTelemetryIfNeeded();
  });

  petWindow.on('hide', () => {
    rescheduleTelemetryIfNeeded();
  });

  petWindow.on('blur', () => {
    if (currentSettings.showDesktopPet) {
      pinPetOnTop();
    }
  });

  petWindow.on('move', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (petMoveTimer) clearTimeout(petMoveTimer);
    petMoveTimer = setTimeout(() => {
      if (!petWindow || petWindow.isDestroyed()) return;
      const [x, y] = petWindow.getPosition();
      currentSettings = { ...currentSettings, petPosition: { x, y } };
      void settingsStore.save(currentSettings);
    }, 350);
  });

  petWindow.on('closed', () => {
    petWindow = null;
    rescheduleTelemetryIfNeeded();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void petWindow.loadURL(`${devServerUrl}#pet`);
  } else {
    void petWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      hash: 'pet',
    });
  }
}

async function setDesktopPetVisible(visible: boolean): Promise<boolean> {
  currentSettings = await settingsStore.save({
    ...currentSettings,
    showDesktopPet: visible,
  });

  if (visible) {
    createPetWindow();
  } else if (petWindow && !petWindow.isDestroyed()) {
    petWindow.hide();
  }

  broadcastSettings();
  refreshTrayUI();
  rescheduleTelemetryIfNeeded();
  return visible;
}

function hasVisibleTelemetryWindow(): boolean {
  const mainVisible = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  );
  const petVisible = Boolean(petWindow && !petWindow.isDestroyed() && petWindow.isVisible());
  return mainVisible || petVisible;
}

function getTelemetryIntervalMs(): number {
  return hasVisibleTelemetryWindow() ? 2500 : 5000;
}

function broadcastSystemSnapshot(snap: SystemSnapshot): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('system:snapshot', snap);
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('system:snapshot', snap);
  }
}

function updateTrayFromSnapshot(snap: SystemSnapshot): void {
  if (!tray) return;
  try {
    const ramPct = Math.round(snap.memory.usagePercent);
    const primaryDisk = snap.disks[0];
    const diskFree = primaryDisk ? formatBytesCompact(primaryDisk.free) : '-';

    if (process.platform === 'darwin') {
      tray.setTitle(currentSettings.showTrayStats ? ` ${ramPct}%` : '');
    }

    tray.setToolTip(
      `TidyDisk\n内存使用: ${ramPct}% (${formatBytesCompact(snap.memory.used)} / ${formatBytesCompact(snap.memory.total)})\n磁盘可用: ${diskFree}`
    );

    const contextMenu = Menu.buildFromTemplate([
      {
        label: `内存: ${ramPct}% (${formatBytesCompact(snap.memory.used)} / ${formatBytesCompact(snap.memory.total)})`,
        enabled: false,
      },
      {
        label: primaryDisk
          ? `磁盘可用: ${diskFree} / ${formatBytesCompact(primaryDisk.total)}`
          : '磁盘状态读取中...',
        enabled: false,
      },
      { type: 'separator' },
      { label: '打开 TidyDisk 主界面', click: () => showAndFocusWindow('dashboard') },
      { label: '命令面板 (⌘P)', click: () => openCommandPaletteInMain() },
      { type: 'separator' },
      {
        label: '区域截图',
        click: () => void performScreenshot({ mode: 'area', pin: false, hideMainWindow: false }),
      },
      {
        label: '区域截图并悬浮贴图',
        click: () => void performScreenshot({ mode: 'area', pin: true, hideMainWindow: false }),
      },
      {
        label: '剪贴板图片悬浮贴图',
        click: () => {
          pinImageFromClipboard();
        },
      },
      ...(pinnedWindows.size > 0
        ? [
            {
              label: `关闭全部悬浮贴图 (${pinnedWindows.size})`,
              click: () => {
                closeAllPinWindows();
              },
            },
          ]
        : []),
      { type: 'separator' },
      { label: '快速查找文件', click: () => showAndFocusWindow('search') },
      { label: '打开画廊', click: () => showAndFocusWindow('media') },
      { label: '网络诊断', click: () => showAndFocusWindow('network') },
      { label: '终端', click: () => showAndFocusWindow('terminal') },
      { label: '扫描可清理文件', click: () => showAndFocusWindow('cleaner') },
      { label: '应用管理', click: () => showAndFocusWindow('apps') },
      { label: '智能整理文件', click: () => showAndFocusWindow('organizer') },
      { type: 'separator' },
      {
        label: '显示桌面悬浮监控（桌宠）',
        type: 'checkbox',
        checked: currentSettings.showDesktopPet,
        click: (menuItem) => {
          void setDesktopPetVisible(menuItem.checked);
        },
      },
      {
        label: '开机自动启动 TidyDisk',
        type: 'checkbox',
        checked: currentSettings.autoLaunch,
        click: async (menuItem) => {
          currentSettings = await settingsStore.save({
            ...currentSettings,
            autoLaunch: menuItem.checked,
          });
          applyAutoLaunchSetting(currentSettings.autoLaunch);
          broadcastSettings();
          refreshTrayUI();
        },
      },
      {
        label: '关闭窗口时最小化到托盘',
        type: 'checkbox',
        checked: currentSettings.minimizeToTray,
        click: async (menuItem) => {
          currentSettings = await settingsStore.save({
            ...currentSettings,
            minimizeToTray: menuItem.checked,
          });
          if (currentSettings.autoLaunch) {
            applyAutoLaunchSetting(true);
          }
          broadcastSettings();
        },
      },
      { type: 'separator' },
      {
        label: '退出 TidyDisk',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(contextMenu);
  } catch {
    // Ignore transient errors
  }
}

function refreshTrayUI(): void {
  if (lastSnapshot) {
    updateTrayFromSnapshot(lastSnapshot);
  } else {
    void pollAndBroadcastSystemSnapshot();
  }
}

async function pollAndBroadcastSystemSnapshot(): Promise<SystemSnapshot | null> {
  if (telemetryInFlight) return lastSnapshot;
  telemetryInFlight = true;
  try {
    const snap = await getSystemSnapshot();
    lastSnapshot = snap;
    updateTrayFromSnapshot(snap);
    broadcastSystemSnapshot(snap);
    if (
      currentSettings.showDesktopPet &&
      petWindow &&
      !petWindow.isDestroyed() &&
      petWindow.isVisible()
    ) {
      pinPetOnTop();
    }
    return snap;
  } catch {
    return lastSnapshot;
  } finally {
    telemetryInFlight = false;
  }
}

function scheduleTelemetryPoll(delayMs?: number): void {
  if (isQuitting) return;
  if (telemetryTimer) {
    clearTimeout(telemetryTimer);
    telemetryTimer = null;
  }
  const delay = delayMs ?? getTelemetryIntervalMs();
  currentTelemetryIntervalMs = delay;
  telemetryTimer = setTimeout(() => {
    telemetryTimer = null;
    if (isQuitting) return;
    void pollAndBroadcastSystemSnapshot().finally(() => {
      scheduleTelemetryPoll();
    });
  }, delay);
}

function rescheduleTelemetryIfNeeded(): void {
  if (isQuitting || !telemetryTimer) return;
  const desired = getTelemetryIntervalMs();
  if (desired !== currentTelemetryIntervalMs) {
    scheduleTelemetryPoll(desired);
  }
}

function setupTray(): void {
  if (tray) return;
  tray = new Tray(createTrayNativeImage());
  tray.on('double-click', () => showAndFocusWindow());
  if (process.platform === 'win32') {
    tray.on('click', () => showAndFocusWindow());
  }
  if (lastSnapshot) {
    updateTrayFromSnapshot(lastSnapshot);
  }
}

function createWindow(): void {
  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#f6f8fb',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 18, y: 18 } : undefined,
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const keepPetAboveMain = () => {
    if (currentSettings.showDesktopPet && petWindow && !petWindow.isDestroyed()) {
      pinPetOnTop();
      petWindow.showInactive();
    }
  };
  mainWindow.on('maximize', keepPetAboveMain);
  mainWindow.on('enter-full-screen', keepPetAboveMain);
  mainWindow.on('leave-full-screen', keepPetAboveMain);
  mainWindow.on('focus', keepPetAboveMain);
  mainWindow.on('show', rescheduleTelemetryIfNeeded);
  mainWindow.on('hide', rescheduleTelemetryIfNeeded);
  mainWindow.on('minimize', rescheduleTelemetryIfNeeded);
  mainWindow.on('restore', rescheduleTelemetryIfNeeded);

  mainWindow.on('close', (event) => {
    if (!isQuitting && currentSettings.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rescheduleTelemetryIfNeeded();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

const MAX_PROCESS_ICON_TARGETS = 60;

async function getWindowsFileIconDataUrl(exePath: string): Promise<string | undefined> {
  try {
    const icon = await app.getFileIcon(exePath, { size: 'normal' });
    return icon && !icon.isEmpty() ? icon.toDataURL() : undefined;
  } catch {
    return undefined;
  }
}

async function getRunningProcessesWithIcons() {
  const snapshot = await getRunningProcesses();
  const iconByAppKey = new Map<string, string>();

  const iconTargets = [...snapshot.apps]
    .sort((a, b) => {
      const aHasPath = a.appPath ? 1 : 0;
      const bHasPath = b.appPath ? 1 : 0;
      if (aHasPath !== bHasPath) return bHasPath - aHasPath;
      const aScore = a.totalMemoryBytes + a.totalCpuPercent * 10 * 1024 * 1024;
      const bScore = b.totalMemoryBytes + b.totalCpuPercent * 10 * 1024 * 1024;
      return bScore - aScore;
    })
    .slice(0, MAX_PROCESS_ICON_TARGETS);

  await Promise.all(
    iconTargets.map(async (group) => {
      try {
        const iconDataUrl = await resolveAppIconDataUrl({
          appPath: group.appPath,
          appName: group.appName,
          windowsGetFileIcon: getWindowsFileIconDataUrl,
        });
        if (iconDataUrl) {
          group.iconDataUrl = iconDataUrl;
          iconByAppKey.set(group.appName.toLowerCase(), iconDataUrl);
        }
      } catch {
        // Isolate per-app icon resolution failures so snapshot always succeeds
      }
    })
  );

  for (const proc of snapshot.processes) {
    const icon = iconByAppKey.get(proc.appName.toLowerCase());
    if (icon) {
      proc.iconDataUrl = icon;
    }
  }

  return snapshot;
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:snapshot', async () => {
    const snap = await getSystemSnapshot();
    lastSnapshot = snap;
    updateTrayFromSnapshot(snap);
    return snap;
  });
  ipcMain.handle('process:list', () => getRunningProcessesWithIcons());
  ipcMain.handle('process:terminate', (_e, pids: number[], force?: boolean) =>
    terminateProcesses(pids, force)
  );
  ipcMain.handle('network:env', () => getNetworkEnvironment());
  ipcMain.handle('network:connections', () => getActiveConnections());
  ipcMain.handle('network:check', () => runConnectivityCheck());
  ipcMain.handle('network:dns', (_e, host: string, recordType?: DnsRecordType) =>
    lookupDns(host, recordType)
  );
  ipcMain.handle('network:tcp', (_e, host: string, port: number, timeoutMs?: number) =>
    probeTcpPort(host, port, timeoutMs)
  );
  ipcMain.handle('network:ping', (_e, host: string, count?: number) => pingHost(host, count));

  ipcMain.handle('terminal:create', (_e, initialCwd?: string) =>
    terminalService.createSession(initialCwd)
  );
  ipcMain.handle('terminal:setCwd', (_e, sessionId: string, cwd: string) =>
    terminalService.setSessionCwd(sessionId, cwd)
  );
  ipcMain.handle('terminal:run', (_e, sessionId: string, command: string) =>
    terminalService.runCommand(sessionId, command)
  );
  ipcMain.handle('terminal:stdin', (_e, sessionId: string, data: string) =>
    terminalService.writeStdin(sessionId, data)
  );
  ipcMain.handle('terminal:interrupt', (_e, sessionId: string) =>
    terminalService.interruptSession(sessionId)
  );
  ipcMain.handle('terminal:close', (_e, sessionId: string) => {
    terminalService.closeSession(sessionId);
  });
  ipcMain.handle('terminal:complete', (_e, sessionId: string, input: string) =>
    terminalService.completePath(sessionId, input)
  );
  ipcMain.handle('terminal:presets', () => getDefaultTerminalPresets());

  ipcMain.handle('system:quickDirs', () => getQuickDirectories());

  ipcMain.handle('cleaner:scan', () => {
    const mergedRules = [...CLEANER_RULES, ...(currentSettings.customCleanerRules || [])];
    return scanCleanableFiles(mergedRules, currentSettings.whitelistPaths || []);
  });
  ipcMain.handle('cleaner:scanDevJunk', (_e, rootDir: string) =>
    scanDevJunkInDirectory(rootDir, 5, currentSettings.whitelistPaths || [])
  );
  ipcMain.handle('cleaner:execute', async (_e, paths: string[], mode: DeleteMode) => {
    const result = await executeCleanup(
      paths,
      mode,
      (p) => shell.trashItem(p),
      currentSettings.whitelistPaths || []
    );
    if (result.deletedCount > 0) {
      await cleanupHistoryStore.record({
        timestamp: result.timestamp,
        mode: result.mode,
        freedBytes: result.freedBytes,
        deletedCount: result.deletedCount,
        failedCount: result.failed.length,
      });
    }
    return result;
  });
  ipcMain.handle('cleaner:history', () => cleanupHistoryStore.getSummary());

  ipcMain.handle('apps:list', () =>
    scanInstalledApps({ windowsGetFileIcon: getWindowsFileIconDataUrl })
  );
  ipcMain.handle(
    'apps:leftovers',
    (_e, appInfo: Pick<InstalledAppInfo, 'id' | 'name' | 'bundleId' | 'appPath'>) =>
      scanAppLeftovers(appInfo)
  );
  ipcMain.handle('apps:startupList', () => scanStartupItems());
  ipcMain.handle('apps:startupToggle', (_e, item: StartupItem, enable: boolean) =>
    toggleStartupItem(item, enable)
  );

  ipcMain.handle('analyzer:scan', (_e, rootPath: string) => analyzeDirectory(rootPath));
  ipcMain.handle('search:files', (_e, query: FileSearchQuery) => searchFiles(query));
  ipcMain.handle('media:scan', (_e, query: MediaScanQuery) => scanMedia(query));
  ipcMain.handle('preview:get', (_e, targetPath: string) => getFilePreview(targetPath));
  ipcMain.handle('cache:stats', () => getThumbnailCacheStats());
  ipcMain.handle('cache:clear', () => clearThumbnailCache());

  ipcMain.handle(
    'duplicates:scan',
    (_e, rootPath: string, options?: { minSizeBytes?: number; ignoreHidden?: boolean }) =>
      scanDuplicatesAndEmptyFolders(rootPath, options)
  );

  ipcMain.handle('organizer:plan', (_e, config: OrganizeRuleConfig) =>
    createOrganizePlan(config)
  );
  ipcMain.handle(
    'organizer:apply',
    (_e, plan: OrganizePlan, selectedIds: string[] | null) =>
      applyOrganizePlan(plan, selectedIds, historyStore)
  );
  ipcMain.handle('organizer:history', () => historyStore.load());
  ipcMain.handle('organizer:undo', (_e, batchId: string) =>
    undoOrganizeBatch(batchId, historyStore)
  );

  ipcMain.handle('watcher:status', () => watcherService.getStatus());
  ipcMain.handle('watcher:update', async (_e, config: WatchOrganizeConfig) => {
    const normalized: WatchOrganizeConfig = {
      enabled: Boolean(config.enabled),
      targetDir: (config.targetDir || '').trim(),
      strategy: config.strategy || 'by-type',
      dateFormat: config.dateFormat || 'YYYY-MM',
      debounceSeconds:
        typeof config.debounceSeconds === 'number' && config.debounceSeconds > 0
          ? config.debounceSeconds
          : 5,
    };

    const status = normalized.enabled
      ? watcherService.start(normalized)
      : watcherService.stop();

    currentSettings = await settingsStore.save({
      ...currentSettings,
      watchConfig: {
        ...normalized,
        enabled: status.running,
      },
    });

    broadcastSettings();
    broadcastWatcherStatus(status);
    return status;
  });

  ipcMain.handle('settings:get', () => settingsStore.load());
  ipcMain.handle('settings:save', async (_e, next: AppSettings) => {
    const prevPet = currentSettings.showDesktopPet;
    const prevSkin = currentSettings.petSkin;
    const prevAutoLaunch = currentSettings.autoLaunch;
    const prevMinimizeToTray = currentSettings.minimizeToTray;

    currentSettings = await settingsStore.save({
      ...next,
      petPosition: next.petPosition ?? currentSettings.petPosition,
      watchConfig: next.watchConfig ?? currentSettings.watchConfig,
      whitelistPaths: Array.isArray(next.whitelistPaths)
        ? next.whitelistPaths
        : currentSettings.whitelistPaths || [],
      customCleanerRules: Array.isArray(next.customCleanerRules)
        ? next.customCleanerRules
        : currentSettings.customCleanerRules || [],
      customTerminalCommands: Array.isArray(next.customTerminalCommands)
        ? next.customTerminalCommands
        : currentSettings.customTerminalCommands || [],
      globalShortcutsEnabled:
        typeof next.globalShortcutsEnabled === 'boolean'
          ? next.globalShortcutsEnabled
          : currentSettings.globalShortcutsEnabled ?? true,
      screenshotDir:
        typeof next.screenshotDir === 'string'
          ? next.screenshotDir
          : currentSettings.screenshotDir || '',
    });

    syncGlobalShortcuts();

    if (prevPet !== currentSettings.showDesktopPet) {
      if (currentSettings.showDesktopPet) {
        createPetWindow();
      } else if (petWindow && !petWindow.isDestroyed()) {
        petWindow.hide();
      }
    } else if (prevSkin !== currentSettings.petSkin) {
      resizePetWindowForSkin(currentSettings.petSkin);
      currentSettings = await settingsStore.save(currentSettings);
    }

    if (
      prevAutoLaunch !== currentSettings.autoLaunch ||
      (currentSettings.autoLaunch && prevMinimizeToTray !== currentSettings.minimizeToTray)
    ) {
      applyAutoLaunchSetting(currentSettings.autoLaunch);
    }

    broadcastSettings();
    refreshTrayUI();
    rescheduleTelemetryIfNeeded();
    return currentSettings;
  });

  ipcMain.handle(
    'ai:testConnection',
    async (_e, config: AIProviderConfig): Promise<AIConnectionTestResult> => {
      const startedAt = Date.now();
      const rawBase = (config?.baseUrl || '').trim().replace(/\/+$/, '');
      if (!rawBase) {
        return {
          ok: false,
          latencyMs: 0,
          message: '请先填写 API Base URL',
        };
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawBase);
      } catch {
        return {
          ok: false,
          latencyMs: 0,
          message: 'API Base URL 格式无效，请以 http:// 或 https:// 开头',
        };
      }

      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return {
          ok: false,
          latencyMs: 0,
          message: '仅支持 http:// 或 https:// 协议的接口地址',
        };
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (config.apiKey && config.apiKey.trim()) {
        headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      }

      const controller = new AbortController();
      const timeoutMs = 8000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const modelsResp = await fetch(`${rawBase}/models`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });

        const latencyMs = Date.now() - startedAt;

        if (modelsResp.ok) {
          let modelCount: number | undefined;
          try {
            const payload = (await modelsResp.json()) as { data?: unknown[]; models?: unknown[] };
            if (Array.isArray(payload?.data)) {
              modelCount = payload.data.length;
            } else if (Array.isArray(payload?.models)) {
              modelCount = payload.models.length;
            }
          } catch {
            // Non-JSON or empty response is still reachable
          }
          return {
            ok: true,
            latencyMs,
            modelCount,
            message:
              typeof modelCount === 'number'
                ? `连接成功（${latencyMs} ms，发现 ${modelCount} 个可用模型）`
                : `连接成功（${latencyMs} ms）`,
          };
        }

        if (modelsResp.status === 401 || modelsResp.status === 403) {
          return {
            ok: false,
            latencyMs,
            message: `鉴权失败 (HTTP ${modelsResp.status})，请检查 API Key 是否正确`,
          };
        }

        // Some OpenAI-compatible gateways don't implement GET /models; fallback to minimal chat probe
        if (modelsResp.status === 404 || modelsResp.status === 405) {
          const chatResp = await fetch(`${rawBase}/chat/completions`, {
            method: 'POST',
            headers: {
              ...headers,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: (config.model || 'gpt-4o-mini').trim(),
              messages: [{ role: 'user', content: 'ping' }],
              max_tokens: 1,
            }),
            signal: controller.signal,
          });
          const chatLatency = Date.now() - startedAt;
          if (chatResp.ok) {
            return {
              ok: true,
              latencyMs: chatLatency,
              message: `连接成功（${chatLatency} ms，模型响应正常）`,
            };
          }
          if (chatResp.status === 401 || chatResp.status === 403) {
            return {
              ok: false,
              latencyMs: chatLatency,
              message: `鉴权失败 (HTTP ${chatResp.status})，请检查 API Key`,
            };
          }
          const errSnippet = (await chatResp.text().catch(() => '')).slice(0, 140);
          return {
            ok: false,
            latencyMs: chatLatency,
            message: `接口返回 HTTP ${chatResp.status}${errSnippet ? `：${errSnippet}` : ''}`,
          };
        }

        const errText = (await modelsResp.text().catch(() => '')).slice(0, 140);
        return {
          ok: false,
          latencyMs,
          message: `连接失败 (HTTP ${modelsResp.status})${errText ? `：${errText}` : ''}`,
        };
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        if (err instanceof Error && err.name === 'AbortError') {
          return {
            ok: false,
            latencyMs,
            message: '连接超时（超过 8 秒），请检查 Base URL 或本地代理设置',
          };
        }
        return {
          ok: false,
          latencyMs,
          message: `无法连接到服务器：${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        clearTimeout(timer);
      }
    }
  );

  ipcMain.handle('pet:openMain', (_e, tab?: string) => {
    showAndFocusWindow(tab || 'dashboard');
  });

  ipcMain.handle('pet:toggle', (_e, visible?: boolean) => {
    const target = typeof visible === 'boolean' ? visible : !currentSettings.showDesktopPet;
    return setDesktopPetVisible(target);
  });

  ipcMain.handle('pet:getPosition', () => {
    if (!petWindow || petWindow.isDestroyed()) return null;
    const [x, y] = petWindow.getPosition();
    return { x, y };
  });

  ipcMain.handle('pet:setPosition', (_e, x: number, y: number) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (currentSettings.petLocked) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    petWindow.setPosition(Math.round(x), Math.round(y), false);
  });

  ipcMain.handle('pet:snapToEdge', async () => {
    if (!petWindow || petWindow.isDestroyed()) return null;
    if (currentSettings.petLocked) return null;
    const bounds = petWindow.getBounds();
    const target = clampPetPositionToWorkArea(
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      currentSettings.petSnapToEdge
    );
    if (target.x !== bounds.x || target.y !== bounds.y) {
      petWindow.setPosition(target.x, target.y, true);
    }
    currentSettings = await settingsStore.save({
      ...currentSettings,
      petPosition: target,
    });
    return target;
  });

  ipcMain.handle('pet:contextMenu', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const setSkin = async (skin: AppSettings['petSkin']) => {
      currentSettings = { ...currentSettings, petSkin: skin };
      resizePetWindowForSkin(skin);
      currentSettings = await settingsStore.save(currentSettings);
      broadcastSettings();
    };
    const menu = Menu.buildFromTemplate([
      { label: '打开 TidyDisk 主界面', click: () => showAndFocusWindow('dashboard') },
      { label: '命令面板 (⌘P)', click: () => openCommandPaletteInMain() },
      { type: 'separator' },
      {
        label: '区域截图',
        click: () => void performScreenshot({ mode: 'area', pin: false, hideMainWindow: false }),
      },
      {
        label: '区域截图并悬浮贴图',
        click: () => void performScreenshot({ mode: 'area', pin: true, hideMainWindow: false }),
      },
      {
        label: '剪贴板图片悬浮贴图',
        click: () => {
          pinImageFromClipboard();
        },
      },
      ...(pinnedWindows.size > 0
        ? [
            {
              label: `关闭全部悬浮贴图 (${pinnedWindows.size})`,
              click: () => {
                closeAllPinWindows();
              },
            },
          ]
        : []),
      { type: 'separator' },
      { label: '快速查找文件', click: () => showAndFocusWindow('search') },
      { label: '打开画廊', click: () => showAndFocusWindow('media') },
      { label: '网络诊断', click: () => showAndFocusWindow('network') },
      { label: '终端', click: () => showAndFocusWindow('terminal') },
      { label: '去清理垃圾文件', click: () => showAndFocusWindow('cleaner') },
      { label: '应用管理', click: () => showAndFocusWindow('apps') },
      { label: '空间分析', click: () => showAndFocusWindow('analyzer') },
      { label: '一键智能整理', click: () => showAndFocusWindow('organizer') },
      { type: 'separator' },
      {
        label: '切换桌宠皮肤',
        submenu: [
          {
            label: '小猫盘灵 (Cat)',
            type: 'radio',
            checked: currentSettings.petSkin === 'cat',
            click: () => void setSkin('cat'),
          },
          {
            label: '能量光球 (Orb)',
            type: 'radio',
            checked: currentSettings.petSkin === 'orb',
            click: () => void setSkin('orb'),
          },
          {
            label: '极简胶囊 (Pill)',
            type: 'radio',
            checked: currentSettings.petSkin === 'pill',
            click: () => void setSkin('pill'),
          },
        ],
      },
      {
        label: '靠边自动吸附',
        type: 'checkbox',
        checked: currentSettings.petSnapToEdge,
        click: async (item) => {
          currentSettings = await settingsStore.save({
            ...currentSettings,
            petSnapToEdge: item.checked,
          });
          broadcastSettings();
        },
      },
      {
        label: '锁定桌宠位置',
        type: 'checkbox',
        checked: currentSettings.petLocked,
        click: async (item) => {
          currentSettings = await settingsStore.save({
            ...currentSettings,
            petLocked: item.checked,
          });
          broadcastSettings();
        },
      },
      { type: 'separator' },
      {
        label: '隐藏桌宠（可在菜单栏/主界面重新开启）',
        click: () => void setDesktopPetVisible(false),
      },
      {
        label: '退出 TidyDisk',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    menu.popup({ window: petWindow });
  });

  ipcMain.handle('dialog:selectFolder', async (_e, defaultPath?: string) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      defaultPath: defaultPath || app.getPath('home'),
      title: '选择文件夹',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('fs:resolveDirectory', async (_e, targetPath: string) => {
    if (!targetPath || typeof targetPath !== 'string') return null;
    try {
      const resolved = path.resolve(targetPath);
      const stat = await fs.promises.stat(resolved);
      return stat.isDirectory() ? resolved : path.dirname(resolved);
    } catch {
      return null;
    }
  });

  ipcMain.handle('shell:showInFolder', (_e, targetPath: string) => {
    shell.showItemInFolder(targetPath);
  });

  ipcMain.handle('shell:openPath', (_e, targetPath: string) => shell.openPath(targetPath));

  // Quick Actions & Floating Pinned Screenshots
  ipcMain.handle('quickAction:screenshot', (_e, options: ScreenshotOptions) =>
    performScreenshot(options || { mode: 'area' })
  );
  ipcMain.handle('quickAction:run', (_e, kind: QuickActionKind) =>
    runSystemQuickAction(kind, {
      screenshotDir: currentSettings.screenshotDir,
      copyText: (text) => clipboard.writeText(text),
      openPath: (targetPath) => shell.openPath(targetPath),
    })
  );
  ipcMain.handle('pin:fromFile', (_e, filePath: string) => pinImageFromFile(filePath));
  ipcMain.handle('pin:fromClipboard', () => pinImageFromClipboard());
  ipcMain.handle('pin:getData', (_e, pinId: string) => pinnedWindows.get(pinId)?.data ?? null);
  ipcMain.handle('pin:resize', (_e, pinId: string, zoom: number) => resizePinWindow(pinId, zoom));
  ipcMain.handle('pin:setOpacity', (_e, pinId: string, opacity: number) =>
    setPinWindowOpacity(pinId, opacity)
  );
  ipcMain.handle('pin:copy', (_e, pinId: string) => copyPinImageToClipboard(pinId));
  ipcMain.handle('pin:saveAs', (_e, pinId: string) => savePinImageAsFile(pinId));
  ipcMain.handle('pin:close', (_e, pinId: string) => closePinWindow(pinId));
  ipcMain.handle('pin:closeAll', () => closeAllPinWindows());
  ipcMain.handle('pin:count', () => pinnedWindows.size);
  ipcMain.handle('pin:contextMenu', (_e, pinId: string) => {
    const entry = pinnedWindows.get(pinId);
    if (!entry || entry.win.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      { label: '复制图片 (⌘C)', click: () => copyPinImageToClipboard(pinId) },
      { label: '另存为 PNG...', click: () => void savePinImageAsFile(pinId) },
      ...(entry.data.filePath
        ? [
            {
              label: '在访达/文件夹中显示',
              click: () => {
                if (entry.data.filePath) shell.showItemInFolder(entry.data.filePath);
              },
            },
          ]
        : []),
      { type: 'separator' },
      { label: '还原 100% 大小', click: () => resizePinWindow(pinId, 1) },
      {
        label: '透明度',
        submenu: [
          { label: '100%', type: 'radio', checked: entry.opacity >= 0.95, click: () => setPinWindowOpacity(pinId, 1) },
          { label: '75%', type: 'radio', checked: entry.opacity >= 0.6 && entry.opacity < 0.95, click: () => setPinWindowOpacity(pinId, 0.75) },
          { label: '45%', type: 'radio', checked: entry.opacity < 0.6, click: () => setPinWindowOpacity(pinId, 0.45) },
        ],
      },
      { type: 'separator' },
      { label: '关闭此贴图 (Esc)', click: () => closePinWindow(pinId) },
      ...(pinnedWindows.size > 1
        ? [{ label: `关闭全部贴图 (${pinnedWindows.size})`, click: () => closeAllPinWindows() }]
        : []),
    ]);
    menu.popup({ window: entry.win });
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  historyStore = new OrganizeHistoryStore(userDataDir);
  cleanupHistoryStore = new CleanupHistoryStore(userDataDir);
  settingsStore = new SettingsStore(userDataDir);
  currentSettings = await settingsStore.load();

  watcherService = new DirectoryWatcherService(historyStore, {
    onAutoOrganized: (status) => {
      broadcastWatcherStatus(status);
    },
    onStatusChange: (status) => {
      broadcastWatcherStatus(status);
    },
  });

  terminalService = new TerminalService({
    onOutput: (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('terminal:output', ev);
      }
    },
    onExit: (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('terminal:exit', ev);
      }
    },
  });

  applyAutoLaunchSetting(currentSettings.autoLaunch);

  if (currentSettings.watchConfig?.enabled && currentSettings.watchConfig.targetDir) {
    watcherService.start(currentSettings.watchConfig);
  }

  protocol.handle('tidydisk-media', async (request) => {
    try {
      const parsed = new URL(request.url);
      const rawPath = parsed.searchParams.get('path');
      if (!rawPath) {
        return new Response('Missing path', { status: 400 });
      }

      if (parsed.hostname === 'thumb') {
        const sizeParam = Number(parsed.searchParams.get('size')) || 320;
        const thumbPath = await getThumbnailFile(rawPath, sizeParam);
        if (!thumbPath) {
          return new Response('Thumbnail unavailable', { status: 404 });
        }
        return net.fetch(pathToFileURL(thumbPath).toString());
      }

      const fileUrl = pathToFileURL(path.resolve(rawPath)).toString();
      const rangeHeader = request.headers.get('range');
      return net.fetch(fileUrl, rangeHeader ? { headers: { Range: rangeHeader } } : undefined);
    } catch {
      return new Response('Invalid media path', { status: 400 });
    }
  });

  registerIpcHandlers();
  createWindow();
  setupTray();
  syncGlobalShortcuts();

  if (currentSettings.showDesktopPet) {
    createPetWindow();
  }

  // Non-blocking background LRU pruning of thumbnail & preview caches on startup
  void pruneThumbnailCache();

  // Centralized single-source system telemetry loop (2.5s active / 5s tray-only)
  void pollAndBroadcastSystemSnapshot().finally(() => {
    scheduleTelemetryPoll();
  });

  app.on('activate', () => {
    showAndFocusWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore
  }
  for (const entry of Array.from(pinnedWindows.values())) {
    if (!entry.win.isDestroyed()) {
      entry.win.destroy();
    }
  }
  pinnedWindows.clear();
  watcherService?.stop();
  terminalService?.killAll();
  if (telemetryTimer) {
    clearTimeout(telemetryTimer);
    telemetryTimer = null;
  }
  if (petMoveTimer) {
    clearTimeout(petMoveTimer);
    petMoveTimer = null;
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.destroy();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !currentSettings.minimizeToTray) {
    app.quit();
  }
});
