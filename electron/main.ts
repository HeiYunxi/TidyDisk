import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import path from 'path';
import zlib from 'zlib';
import { getQuickDirectories } from './core/platform';
import { getSystemSnapshot } from './core/systemMonitor';
import { executeCleanup, scanCleanableFiles, scanDevJunkInDirectory } from './core/cleanerService';
import { analyzeDirectory } from './core/analyzerService';
import { scanDuplicatesAndEmptyFolders } from './core/duplicateService';
import {
  applyOrganizePlan,
  createOrganizePlan,
  OrganizeHistoryStore,
  undoOrganizeBatch,
} from './core/organizerService';
import { DEFAULT_SETTINGS, SettingsStore } from './core/settingsStore';
import { AppSettings, DeleteMode, OrganizePlan, OrganizeRuleConfig } from './core/types';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let trayTimer: NodeJS.Timeout | null = null;
let isQuitting = false;
let currentSettings: AppSettings = { ...DEFAULT_SETTINGS };

let historyStore: OrganizeHistoryStore;
let settingsStore: SettingsStore;

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 3 ? 1 : 0)} ${units[i]}`;
}

/**
 * Generates a crisp 18x18 RGBA PNG icon programmatically (no external binary assets needed).
 * Draws a minimal rounded disk/spark glyph that adapts nicely to macOS template mode and Windows tray.
 */
function createTrayNativeImage(): Electron.NativeImage {
  const size = 18;
  const raw = Buffer.alloc(size * (size * 4 + 1));

  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = 7.4;
  const innerR = 4.2;
  const dotR = 1.7;

  // Use dark ink on macOS template image (macOS auto-inverts for light/dark menu bar),
  // and vibrant sky-blue on Windows for crisp visibility on both light & dark taskbars.
  const isMac = process.platform === 'darwin';
  const color = isMac ? [24, 24, 27] : [37, 99, 235];

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // PNG filter type 0
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const onRing = dist <= outerR && dist >= innerR;
      const onDot = dist <= dotR;
      // Cut a small clean notch at top-right to resemble a disk gauge arc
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

async function refreshTrayStats(): Promise<void> {
  if (!tray) return;
  try {
    const snap = await getSystemSnapshot();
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
      { label: '扫描可清理文件', click: () => showAndFocusWindow('cleaner') },
      { label: '智能整理文件', click: () => showAndFocusWindow('organizer') },
      { type: 'separator' },
      {
        label: '关闭窗口时最小化到托盘',
        type: 'checkbox',
        checked: currentSettings.minimizeToTray,
        click: async (menuItem) => {
          currentSettings = await settingsStore.save({
            ...currentSettings,
            minimizeToTray: menuItem.checked,
          });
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

function setupTray(): void {
  if (tray) return;
  tray = new Tray(createTrayNativeImage());
  tray.on('double-click', () => showAndFocusWindow());
  if (process.platform === 'win32') {
    tray.on('click', () => showAndFocusWindow());
  }
  void refreshTrayStats();
  trayTimer = setInterval(() => {
    void refreshTrayStats();
  }, 5000);
}

function createWindow(): void {
  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#f8fafc',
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

  mainWindow.on('close', (event) => {
    if (!isQuitting && currentSettings.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:snapshot', () => getSystemSnapshot());
  ipcMain.handle('system:quickDirs', () => getQuickDirectories());

  ipcMain.handle('cleaner:scan', () => scanCleanableFiles());
  ipcMain.handle('cleaner:scanDevJunk', (_e, rootDir: string) =>
    scanDevJunkInDirectory(rootDir)
  );
  ipcMain.handle('cleaner:execute', (_e, paths: string[], mode: DeleteMode) =>
    executeCleanup(paths, mode, (p) => shell.trashItem(p))
  );

  ipcMain.handle('analyzer:scan', (_e, rootPath: string) => analyzeDirectory(rootPath));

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

  ipcMain.handle('settings:get', () => settingsStore.load());
  ipcMain.handle('settings:save', async (_e, next: AppSettings) => {
    currentSettings = await settingsStore.save(next);
    void refreshTrayStats();
    return currentSettings;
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

  ipcMain.handle('shell:showInFolder', (_e, targetPath: string) => {
    shell.showItemInFolder(targetPath);
  });

  ipcMain.handle('shell:openPath', (_e, targetPath: string) => shell.openPath(targetPath));
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  historyStore = new OrganizeHistoryStore(userDataDir);
  settingsStore = new SettingsStore(userDataDir);
  currentSettings = await settingsStore.load();

  registerIpcHandlers();
  createWindow();
  setupTray();

  app.on('activate', () => {
    showAndFocusWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (trayTimer) {
    clearInterval(trayTimer);
    trayTimer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !currentSettings.minimizeToTray) {
    app.quit();
  }
});
