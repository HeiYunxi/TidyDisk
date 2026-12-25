import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { expandPath, isProtectedPath } from '../electron/core/platform';
import { getSystemSnapshot, parseMacVmStat } from '../electron/core/systemMonitor';
import {
  executeCleanup,
  filterNestedPaths,
  scanDevJunkInDirectory,
  scanSingleRule,
} from '../electron/core/cleanerService';
import { analyzeDirectory } from '../electron/core/analyzerService';
import { searchFiles } from '../electron/core/searchService';
import { scanMedia } from '../electron/core/mediaService';
import {
  buildThumbUrl,
  classifyPreviewKind,
  clearThumbnailCache,
  getFilePreview,
  getThumbnailCacheStats,
  getThumbnailFile,
  pruneThumbnailCache,
} from '../electron/core/previewService';
import {
  buildProcessSnapshot,
  computeWindowsCpuDeltas,
  extractAppBundlePath,
  getRunningProcesses,
  isProtectedProcess,
  parsePsOutput,
  parseWindowsProcessJson,
} from '../electron/core/processMonitor';
import {
  clearAppIconMemoryCache,
  extractMacAppIconDataUrl,
  findMacAppBundlePath,
  resolveAppIconDataUrl,
  resolveMacAppIcnsPath,
} from '../electron/core/appIconService';
import {
  buildScreenshotFileName,
  computePinnedWindowBounds,
  computeScaledPinSize,
  getDefaultScreenshotDir,
  getPrimaryLocalIpv4Addresses,
  resolveScreenshotDir,
  runSystemQuickAction,
} from '../electron/core/quickActionService';
import { matchPaletteQuery } from '../src/components/CommandPaletteModal';
import {
  deriveStartupDisplayName,
  matchAppLeftoverName,
  parseLaunchAgentPlistJson,
  parseWindowsRegistryUninstallJson,
  parseWindowsStartupJson,
  scanAppLeftovers,
  scanStartupItems,
  toggleStartupItem,
} from '../electron/core/appManagerService';
import { scanDuplicatesAndEmptyFolders } from '../electron/core/duplicateService';
import {
  applyOrganizePlan,
  createOrganizePlan,
  OrganizeHistoryStore,
  undoOrganizeBatch,
} from '../electron/core/organizerService';
import { DirectoryWatcherService } from '../electron/core/watcherService';
import {
  clampPetOpacity,
  DEFAULT_SETTINGS,
  normalizeAccentColor,
  normalizeSurfaceStyle,
  normalizeTheme,
  PET_OPACITY_MAX,
  PET_OPACITY_MIN,
  SettingsStore,
} from '../electron/core/settingsStore';
import {
  getNetworkEnvironment,
  parseMacLsofOutput,
  parseMacScutilProxy,
  parsePingOutput,
  parseWindowsNetstatOutput,
  probeTcpPort,
  validateHostInput,
} from '../electron/core/networkService';
import {
  completePathInDir,
  getDefaultTerminalPresets,
  parseStandaloneCd,
  TerminalService,
} from '../electron/core/terminalService';
import { parseAnsiSegments } from '../src/utils/ansi';
import type { TerminalExitEvent, TerminalOutputEvent } from '../electron/core/types';

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tidydisk-test-'));
});

afterEach(async () => {
  await fs.promises.rm(tempRoot, { recursive: true, force: true });
});

describe('platform & safety guards', () => {
  it('expands home and Windows env variables', () => {
    const homeExpanded = expandPath('~/Downloads');
    expect(homeExpanded).toBe(path.normalize(path.join(os.homedir(), 'Downloads')));

    const winExpanded = expandPath('%LOCALAPPDATA%\\Temp');
    expect(winExpanded.toLowerCase()).toContain('temp');
  });

  it('protects critical macOS and Windows system paths', () => {
    expect(isProtectedPath(os.homedir())).toBe(true);
    expect(isProtectedPath(path.join(os.homedir(), 'Downloads'))).toBe(true);
    expect(isProtectedPath(path.join(os.homedir(), 'Downloads', 'old.dmg'))).toBe(false);

    expect(isProtectedPath('/', 'darwin')).toBe(true);
    expect(isProtectedPath('/System/Library', 'darwin')).toBe(true);
    expect(isProtectedPath('/usr/bin', 'darwin')).toBe(true);

    expect(isProtectedPath('C:\\Windows\\System32', 'win32')).toBe(true);
    expect(isProtectedPath('C:\\Program Files\\App', 'win32')).toBe(true);
    expect(isProtectedPath('C:\\Users\\demo\\Downloads\\app.exe', 'win32')).toBe(false);
  });
});

describe('system monitor', () => {
  it('parses macOS vm_stat output accurately', () => {
    const sample = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages active:                             50000.
Pages inactive:                           20000.
Pages speculative:                         2000.
Pages wired down:                         30000.
Pages purgeable:                           5000.
File-backed pages:                        25000.
Pages occupied by compressor:             10000.`;

    const total = 16 * 1024 * 1024 * 1024;
    const stats = parseMacVmStat(sample, total);
    expect(stats).not.toBeNull();
    expect(stats!.total).toBe(total);
    expect(stats!.wired).toBe(30000 * 16384);
    expect(stats!.compressed).toBe(10000 * 16384);
    expect(stats!.usagePercent).toBeGreaterThan(0);
    expect(stats!.usagePercent).toBeLessThan(100);
  });

  it('returns live system snapshot with memory, cpu, and disks', async () => {
    const snap = await getSystemSnapshot();
    expect(snap.memory.total).toBeGreaterThan(0);
    expect(snap.cpu.cores).toBeGreaterThan(0);
    expect(snap.disks.length).toBeGreaterThan(0);
  });
});

describe('cleaner service', () => {
  it('scans rule directory, dev junk, and executes safe trash + permanent cleanup', async () => {
    const cacheDir = path.join(tempRoot, 'mock-cache');
    await fs.promises.mkdir(cacheDir, { recursive: true });
    const fileA = path.join(cacheDir, 'a.log');
    const fileB = path.join(cacheDir, 'b.log');
    await fs.promises.writeFile(fileA, 'x'.repeat(2048));
    await fs.promises.writeFile(fileB, 'y'.repeat(1024));

    const ruleRes = await scanSingleRule({
      id: 'test-rule',
      name: 'Test Cache',
      description: 'Test',
      category: 'system',
      risk: 'safe',
      platforms: ['darwin', 'win32', 'linux'],
      paths: [cacheDir],
      cleanContentsOnly: true,
    });
    expect(ruleRes.itemCount).toBe(2);
    expect(ruleRes.totalSize).toBe(3072);

    // Test safe trash handler & protected-path rejection
    const trashed: string[] = [];
    const trashRes = await executeCleanup(
      [fileA, os.homedir()],
      'trash',
      async (p) => {
        trashed.push(p);
        await fs.promises.unlink(p);
      }
    );
    expect(trashRes.deletedCount).toBe(1);
    expect(trashRes.failed.length).toBe(1);
    expect(trashed).toEqual([fileA]);

    // Test permanent delete
    const permRes = await executeCleanup([fileB], 'permanent', async () => {});
    expect(permRes.deletedCount).toBe(1);
    expect(fs.existsSync(fileB)).toBe(false);

    // Test dev junk scanner
    const projDir = path.join(tempRoot, 'projects', 'demo-app', 'node_modules');
    await fs.promises.mkdir(projDir, { recursive: true });
    await fs.promises.writeFile(path.join(projDir, 'pkg.js'), 'console.log(1)'.repeat(200));
    const devJunk = await scanDevJunkInDirectory(path.join(tempRoot, 'projects'));
    expect(devJunk.length).toBe(1);
    expect(devJunk[0].projectName).toBe('demo-app');
    expect(devJunk[0].kind).toBe('node_modules');
  });

  it('filters nested child paths without falsely collapsing sibling prefixes', async () => {
    const parent = path.join(tempRoot, 'foo');
    const nested = path.join(parent, 'nested', 'deep.log');
    const siblingPrefix = path.join(tempRoot, 'foobar', 'keep.log');

    const filtered = filterNestedPaths([nested, parent, siblingPrefix, parent]);
    expect(filtered).toEqual([path.resolve(parent), path.resolve(siblingPrefix)]);

    await fs.promises.mkdir(path.dirname(nested), { recursive: true });
    await fs.promises.mkdir(path.dirname(siblingPrefix), { recursive: true });
    await fs.promises.writeFile(nested, 'a'.repeat(1000));
    await fs.promises.writeFile(siblingPrefix, 'b'.repeat(500));

    const trashed: string[] = [];
    const res = await executeCleanup([nested, parent, siblingPrefix], 'trash', async (p) => {
      trashed.push(p);
      await fs.promises.rm(p, { recursive: true, force: true });
    });

    expect(res.deletedCount).toBe(2);
    expect(res.failed.length).toBe(0);
    expect(res.freedBytes).toBe(1500);
    expect(trashed).toEqual([path.resolve(parent), path.resolve(siblingPrefix)]);
  });
});

describe('analyzer & duplicate services', () => {
  it('analyzes directory tree, categories, large files, duplicates, and empty dirs', async () => {
    const subA = path.join(tempRoot, 'subA');
    const subB = path.join(tempRoot, 'subB');
    const emptySub = path.join(tempRoot, 'emptyFolder', 'nestedEmpty');
    const dsStoreOnlyDir = path.join(tempRoot, 'finderVisitedEmpty');
    await fs.promises.mkdir(subA, { recursive: true });
    await fs.promises.mkdir(subB, { recursive: true });
    await fs.promises.mkdir(emptySub, { recursive: true });
    await fs.promises.mkdir(dsStoreOnlyDir, { recursive: true });
    await fs.promises.writeFile(path.join(dsStoreOnlyDir, '.DS_Store'), 'meta');

    const payloadDup = Buffer.alloc(4096, 'A');
    const payloadSameSizeDiff = Buffer.alloc(4096, 'B');
    const payloadLarge = Buffer.alloc(12000, 'C');

    await fs.promises.writeFile(path.join(subA, 'photo.png'), payloadDup);
    await fs.promises.writeFile(path.join(subB, 'photo-copy.png'), payloadDup);
    await fs.promises.writeFile(path.join(subB, 'other.png'), payloadSameSizeDiff);
    await fs.promises.writeFile(path.join(subA, 'movie.mp4'), payloadLarge);

    const analysis = await analyzeDirectory(tempRoot);
    expect(analysis.totalFiles).toBe(5);
    expect(analysis.topLargeFiles[0].name).toBe('movie.mp4');
    expect(analysis.categories.some((c) => c.category === 'images')).toBe(true);
    expect(analysis.categories.some((c) => c.category === 'videos')).toBe(true);

    const dupRes = await scanDuplicatesAndEmptyFolders(tempRoot, { minSizeBytes: 1024 });
    expect(dupRes.totalGroups).toBe(1);
    expect(dupRes.groups[0].files.length).toBe(2);
    expect(dupRes.totalWastedBytes).toBe(4096);
    expect(dupRes.emptyFolders.length).toBe(3); // nestedEmpty + emptyFolder + finderVisitedEmpty (.DS_Store only)
    expect(dupRes.emptyFolders).toContain(dsStoreOnlyDir);
  });
});

describe('smart organizer with dry-run & one-click undo', () => {
  it('plans moves, resolves conflicts, skips active downloads, applies, and fully undoes', async () => {
    const messyDir = path.join(tempRoot, 'messy');
    const historyDir = path.join(tempRoot, 'history');
    await fs.promises.mkdir(messyDir, { recursive: true });

    await fs.promises.writeFile(path.join(messyDir, 'pic.jpg'), 'img');
    await fs.promises.writeFile(path.join(messyDir, 'doc.pdf'), 'pdf');
    await fs.promises.writeFile(path.join(messyDir, 'downloading.crdownload'), 'tmp');
    await fs.promises.writeFile(path.join(messyDir, '.hidden'), 'dot');

    // Pre-create an existing file inside 图片 to test conflict avoidance
    await fs.promises.mkdir(path.join(messyDir, '图片'), { recursive: true });
    await fs.promises.writeFile(path.join(messyDir, '图片', 'pic.jpg'), 'existing');

    const plan = await createOrganizePlan({
      targetDir: messyDir,
      strategy: 'by-type',
      dateFormat: 'YYYY-MM',
      ignoreHidden: true,
      skipActiveDownloads: true,
      includeSubfolders: false,
      customMappings: { '.pdf': '重要文档' },
    });

    expect(plan.moves.length).toBe(2);
    expect(plan.skippedCount).toBe(2); // .hidden + .crdownload

    const picMove = plan.moves.find((m) => m.fileName === 'pic.jpg')!;
    expect(picMove.conflictResolved).toBe(true);
    expect(picMove.newFileName).toBe('pic (1).jpg');

    const pdfMove = plan.moves.find((m) => m.fileName === 'doc.pdf')!;
    expect(pdfMove.categoryFolder).toBe('重要文档');

    const store = new OrganizeHistoryStore(historyDir);
    const applyRes = await applyOrganizePlan(plan, null, store);
    expect(applyRes.movedCount).toBe(2);
    expect(fs.existsSync(path.join(messyDir, '图片', 'pic (1).jpg'))).toBe(true);
    expect(fs.existsSync(path.join(messyDir, '重要文档', 'doc.pdf'))).toBe(true);
    // Original existing file must remain untouched!
    expect(fs.readFileSync(path.join(messyDir, '图片', 'pic.jpg'), 'utf-8')).toBe('existing');

    // Undo the batch
    const undoRes = await undoOrganizeBatch(applyRes.batchId, store);
    expect(undoRes.restoredCount).toBe(2);
    expect(fs.existsSync(path.join(messyDir, 'pic.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(messyDir, 'doc.pdf'))).toBe(true);
    // Newly created empty folder `重要文档` should be cleaned up; pre-existing `图片` stays!
    expect(fs.existsSync(path.join(messyDir, '重要文档'))).toBe(false);
    expect(fs.existsSync(path.join(messyDir, '图片', 'pic.jpg'))).toBe(true);
  });
});

describe('directory watcher auto-organize service', () => {
  it('debounces file changes, auto-moves completed files, skips active downloads, and records undo history', async () => {
    const watchDir = path.join(tempRoot, 'watched');
    const historyDir = path.join(tempRoot, 'watch-history');
    await fs.promises.mkdir(watchDir, { recursive: true });

    const store = new OrganizeHistoryStore(historyDir);
    let callbackMoved = 0;
    const watcher = new DirectoryWatcherService(store, {
      onAutoOrganized: (_status, movedCount) => {
        callbackMoved += movedCount;
      },
    });

    try {
      const started = watcher.start({
        enabled: true,
        targetDir: watchDir,
        strategy: 'by-type',
        dateFormat: 'YYYY-MM',
        debounceSeconds: 0.15,
      });
      expect(started.running).toBe(true);
      // Allow macOS FSEvents / Windows ReadDirectoryChangesW watcher to attach
      await new Promise((resolve) => setTimeout(resolve, 80));

      await fs.promises.writeFile(path.join(watchDir, 'report.pdf'), 'pdf-content');
      await fs.promises.writeFile(path.join(watchDir, 'pending.crdownload'), 'partial');

      const expectedMovedPath = path.join(watchDir, '文档', 'report.pdf');
      const deadline = Date.now() + 3000;
      while (
        (!fs.existsSync(expectedMovedPath) || watcher.getStatus().totalAutoMoved < 1) &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(fs.existsSync(expectedMovedPath)).toBe(true);
      expect(fs.existsSync(path.join(watchDir, 'report.pdf'))).toBe(false);
      expect(fs.existsSync(path.join(watchDir, 'pending.crdownload'))).toBe(true);

      const status = watcher.getStatus();
      expect(status.running).toBe(true);
      expect(status.totalAutoMoved).toBe(1);
      expect(status.lastRunAt).not.toBeNull();
      expect(status.lastError).toBeNull();
      expect(callbackMoved).toBe(1);

      const batches = await store.load();
      expect(batches.length).toBe(1);
      expect(batches[0].moves.length).toBe(1);
      expect(batches[0].moves[0].to).toBe(path.join(watchDir, '文档', 'report.pdf'));
    } finally {
      const stopped = watcher.stop();
      expect(stopped.running).toBe(false);
    }
  });
});

describe('fast file search service', () => {
  it('supports multi-keyword, wildcard, category, size, and node_modules filters', async () => {
    const docsDir = path.join(tempRoot, '工作文档');
    const nmDir = path.join(tempRoot, 'node_modules', 'demo');
    await fs.promises.mkdir(docsDir, { recursive: true });
    await fs.promises.mkdir(nmDir, { recursive: true });

    await fs.promises.writeFile(path.join(docsDir, '2026-项目合同-终稿.pdf'), Buffer.alloc(4096, 'P'));
    await fs.promises.writeFile(path.join(docsDir, '2026-会议纪要.docx'), Buffer.alloc(512, 'D'));
    await fs.promises.writeFile(path.join(docsDir, '封面海报.png'), Buffer.alloc(8192, 'I'));
    await fs.promises.writeFile(path.join(nmDir, '2026-internal.pdf'), Buffer.alloc(2048, 'N'));

    // Multi-token search (skipping node_modules by default)
    const multiRes = await searchFiles({
      rootPath: tempRoot,
      keyword: '2026 合同',
      useSpotlight: false,
    });
    expect(multiRes.items.length).toBe(1);
    expect(multiRes.items[0].name).toBe('2026-项目合同-终稿.pdf');

    // Wildcard + size filter
    const wildcardRes = await searchFiles({
      rootPath: tempRoot,
      keyword: '*.pdf',
      minSizeBytes: 3000,
      useSpotlight: false,
    });
    expect(wildcardRes.items.length).toBe(1);
    expect(wildcardRes.items[0].name).toBe('2026-项目合同-终稿.pdf');

    // Category filter (images)
    const imgRes = await searchFiles({
      rootPath: tempRoot,
      keyword: '',
      category: 'images',
      useSpotlight: false,
    });
    expect(imgRes.items.length).toBe(1);
    expect(imgRes.items[0].name).toBe('封面海报.png');

    // Include node_modules when explicitly enabled
    const withNmRes = await searchFiles({
      rootPath: tempRoot,
      keyword: '2026 *.pdf',
      includeNodeModules: true,
      useSpotlight: false,
    });
    expect(withNmRes.items.length).toBe(2);
  });
});

describe('file preview service', () => {
  it('classifies preview kinds and builds mediaUrl / truncated text previews', async () => {
    expect(classifyPreviewKind('photo.jpeg')).toBe('image');
    expect(classifyPreviewKind('clip.mov')).toBe('video');
    expect(classifyPreviewKind('track.mp3')).toBe('audio');
    expect(classifyPreviewKind('doc.pdf')).toBe('pdf');
    expect(classifyPreviewKind('notes.md')).toBe('text');
    expect(classifyPreviewKind('archive.zip')).toBe('unsupported');

    const imgFile = path.join(tempRoot, 'sample.jpg');
    const txtFile = path.join(tempRoot, 'notes.txt');
    const bigLog = path.join(tempRoot, 'big.log');
    await fs.promises.writeFile(imgFile, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    await fs.promises.writeFile(txtFile, 'Hello TidyDisk Preview');
    await fs.promises.writeFile(bigLog, 'A'.repeat(80 * 1024));

    const imgPreview = await getFilePreview(imgFile);
    expect(imgPreview.kind).toBe('image');
    expect(imgPreview.mediaUrl).toContain('tidydisk-media://local?path=');
    expect(buildThumbUrl(imgFile, 320)).toContain('tidydisk-media://thumb?path=');

    const svgFile = path.join(tempRoot, 'icon.svg');
    await fs.promises.writeFile(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const svgThumb = await getThumbnailFile(svgFile, 160);
    expect(svgThumb).toBe(path.resolve(svgFile));

    const txtPreview = await getFilePreview(txtFile);
    expect(txtPreview.kind).toBe('text');
    expect(txtPreview.textContent).toBe('Hello TidyDisk Preview');
    expect(txtPreview.truncated).toBe(false);

    const logPreview = await getFilePreview(bigLog);
    expect(logPreview.kind).toBe('text');
    expect(logPreview.truncated).toBe(true);
    expect(logPreview.textContent!.length).toBe(64 * 1024);
  });

  it('tracks thumbnail cache stats, prunes expired/LRU files by age & size cap, and clears cache', async () => {
    const thumbDir = path.join(tempRoot, 'tidydisk-thumb-cache');
    const previewDir = path.join(tempRoot, 'tidydisk-preview-cache');
    await fs.promises.mkdir(thumbDir, { recursive: true });
    await fs.promises.mkdir(previewDir, { recursive: true });

    const expiredFile = path.join(thumbDir, 'expired.jpg');
    const oldFile = path.join(thumbDir, 'old.jpg');
    const midFile = path.join(previewDir, 'mid.jpg');
    const newestFile = path.join(previewDir, 'newest.jpg');

    await fs.promises.writeFile(expiredFile, Buffer.alloc(1000, 'E'));
    await fs.promises.writeFile(oldFile, Buffer.alloc(2000, 'O'));
    await fs.promises.writeFile(midFile, Buffer.alloc(2000, 'M'));
    await fs.promises.writeFile(newestFile, Buffer.alloc(1500, 'N'));

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    await fs.promises.utimes(expiredFile, new Date(now - 20 * dayMs), new Date(now - 20 * dayMs));
    await fs.promises.utimes(oldFile, new Date(now - 5 * dayMs), new Date(now - 5 * dayMs));
    await fs.promises.utimes(midFile, new Date(now - 2 * dayMs), new Date(now - 2 * dayMs));
    await fs.promises.utimes(newestFile, new Date(now - 1000), new Date(now - 1000));

    const dirs = [thumbDir, previewDir];
    const initialStats = await getThumbnailCacheStats(dirs);
    expect(initialStats.fileCount).toBe(4);
    expect(initialStats.totalBytes).toBe(6500);

    // Prune files older than 14 days (expiredFile) and cap total size to 3600 bytes (also removes oldFile)
    const pruned = await pruneThumbnailCache(3600, 14, dirs);
    expect(pruned.removedFiles).toBe(2);
    expect(pruned.freedBytes).toBe(3000);
    expect(fs.existsSync(expiredFile)).toBe(false);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(midFile)).toBe(true);
    expect(fs.existsSync(newestFile)).toBe(true);

    const afterPrune = await getThumbnailCacheStats(dirs);
    expect(afterPrune.fileCount).toBe(2);
    expect(afterPrune.totalBytes).toBe(3500);

    const cleared = await clearThumbnailCache(dirs);
    expect(cleared.removedFiles).toBe(2);
    expect(cleared.freedBytes).toBe(3500);

    const emptyStats = await getThumbnailCacheStats(dirs);
    expect(emptyStats.fileCount).toBe(0);
    expect(emptyStats.totalBytes).toBe(0);
  });
});

describe('running apps and process monitor', () => {
  it('groups macOS app helpers, parses Windows JSON, and enforces protected process guards', async () => {
    const samplePs = `
  101     1  12.5 524288 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  102   101   4.2 262144 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer)
  200     1   1.1  65536 /System/Library/CoreServices/WindowServer
`;
    const macProcs = parsePsOutput(samplePs);
    expect(macProcs.length).toBe(3);

    const snap = buildProcessSnapshot(macProcs, 16 * 1024 * 1024 * 1024);
    expect(snap.totalApps).toBe(2);
    const chrome = snap.apps.find((a) => a.appName === 'Google Chrome')!;
    expect(chrome.processCount).toBe(2);
    expect(chrome.totalMemoryBytes).toBe((524288 + 262144) * 1024);
    expect(chrome.totalCpuPercent).toBe(16.7);
    expect(chrome.protected).toBe(false);

    const winServer = snap.apps.find((a) => a.appName === 'WindowServer')!;
    expect(winServer.protected).toBe(true);

    // Windows PowerShell JSON parsing (array & single object)
    const winJson = JSON.stringify([
      { Id: 4001, ProcessName: 'Code', WorkingSet64: 500_000_000, Path: 'C:\\Program Files\\VSCode\\Code.exe' },
      { Id: 4002, ProcessName: 'lsass', WorkingSet64: 20_000_000, Path: 'C:\\Windows\\System32\\lsass.exe' },
    ]);
    const winProcs = parseWindowsProcessJson(winJson);
    expect(winProcs.length).toBe(2);
    expect(winProcs[0].protected).toBe(false);
    expect(winProcs[1].protected).toBe(true);

    expect(isProtectedProcess(process.pid, 'node')).toBe(true);
    expect(isProtectedProcess(1, 'launchd')).toBe(true);
    expect(isProtectedProcess(99999, 'Spotify', 'Spotify')).toBe(false);

    const live = await getRunningProcesses();
    expect(live.totalProcesses).toBeGreaterThan(0);
    expect(live.totalApps).toBeGreaterThan(0);
  }, 15000);

  it('computes real Windows process CPU% deltas across samples', () => {
    const firstRows = [
      { Id: 1001, ProcessName: 'Code', CPU: 10.0, WorkingSet64: 500_000_000 },
      { Id: 1002, ProcessName: 'Node', CPU: 5.0, WorkingSet64: 200_000_000 },
      { Id: 1003, ProcessName: 'System', CPU: null, WorkingSet64: 10_000_000 },
    ];

    // First sample has no previous map -> all 0%, populates nextCpuMap
    const first = computeWindowsCpuDeltas(firstRows, new Map(), 0, 4);
    expect(first.cpuPercentByPid.get(1001)).toBe(0);
    expect(first.cpuPercentByPid.get(1002)).toBe(0);
    expect(first.nextCpuMap.get(1001)).toBe(10.0);
    expect(first.nextCpuMap.has(1003)).toBe(false);

    // Second sample after 2s on 4 cores (8 core-seconds total):
    // PID 1001: +2.0s -> 25.0%, PID 1002: -1.0s (PID reuse) -> 0%, PID 1004: new -> 0%
    const secondRows = [
      { Id: 1001, ProcessName: 'Code', CPU: 12.0, WorkingSet64: 520_000_000 },
      { Id: 1002, ProcessName: 'Node', CPU: 4.0, WorkingSet64: 210_000_000 },
      { Id: 1003, ProcessName: 'System', CPU: null, WorkingSet64: 10_000_000 },
      { Id: 1004, ProcessName: 'Chrome', CPU: 1.5, WorkingSet64: 300_000_000 },
    ];
    const second = computeWindowsCpuDeltas(secondRows, first.nextCpuMap, 2, 4);
    expect(second.cpuPercentByPid.get(1001)).toBe(25);
    expect(second.cpuPercentByPid.get(1002)).toBe(0);
    expect(second.cpuPercentByPid.get(1003)).toBe(0);
    expect(second.cpuPercentByPid.get(1004)).toBe(0);
    expect(second.nextCpuMap.get(1004)).toBe(1.5);

    const parsedWithDeltas = parseWindowsProcessJson(
      JSON.stringify(secondRows),
      second.cpuPercentByPid
    );
    expect(parsedWithDeltas.find((p) => p.pid === 1001)?.cpuPercent).toBe(25);
    expect(parsedWithDeltas.find((p) => p.pid === 1004)?.cpuPercent).toBe(0);
  });

  it('extracts outermost macOS .app bundle paths and Windows .exe paths for native icons', () => {
    // macOS top-level .app and nested helper .app inside parent .app
    expect(
      extractAppBundlePath('/Applications/IntelliJ IDEA.app/Contents/MacOS/idea', 'darwin')
    ).toBe('/Applications/IntelliJ IDEA.app');
    expect(
      extractAppBundlePath(
        '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/130/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)',
        'darwin'
      )
    ).toBe('/Applications/Google Chrome.app');
    // Bare CLI binaries return undefined so they keep the monogram fallback
    expect(extractAppBundlePath('/usr/bin/java', 'darwin')).toBeUndefined();
    expect(extractAppBundlePath('node', 'darwin')).toBeUndefined();

    // Windows .exe paths
    expect(
      extractAppBundlePath('C:\\Program Files\\Microsoft VS Code\\Code.exe', 'win32')
    ).toBe('C:\\Program Files\\Microsoft VS Code\\Code.exe');
    expect(extractAppBundlePath('System', 'win32')).toBeUndefined();

    // Verify buildProcessSnapshot propagates appPath onto AppProcessGroup
    const procs = parsePsOutput(
      '501 1 8.5 256000 /Applications/WeChat.app/Contents/MacOS/WeChat\n' +
        '502 501 1.2 64000 /Applications/WeChat.app/Contents/MacOS/WeChat Helper\n'
    );
    const snap = buildProcessSnapshot(procs, 16 * 1024 * 1024 * 1024);
    expect(snap.apps[0].appName).toBe('WeChat');
    expect(snap.apps[0].appPath).toBe('/Applications/WeChat.app');
  });
});

describe('flat cross-folder media gallery scanner', () => {
  it('flattens nested images/videos and handles Photos Library originals vs derivatives', async () => {
    const deepDir = path.join(tempRoot, '2026', 'vacation', 'day1');
    const photosOriginals = path.join(tempRoot, 'Photos Library.photoslibrary', 'originals', '7');
    const photosDerivatives = path.join(
      tempRoot,
      'Photos Library.photoslibrary',
      'resources',
      'derivatives',
      '7'
    );
    await fs.promises.mkdir(deepDir, { recursive: true });
    await fs.promises.mkdir(photosOriginals, { recursive: true });
    await fs.promises.mkdir(photosDerivatives, { recursive: true });

    await fs.promises.writeFile(path.join(deepDir, 'sunset.jpg'), Buffer.alloc(4096, 'J'));
    await fs.promises.writeFile(path.join(deepDir, 'beach.mov'), Buffer.alloc(8192, 'M'));
    await fs.promises.writeFile(path.join(deepDir, 'readme.txt'), 'ignore me');
    await fs.promises.writeFile(path.join(photosOriginals, 'IMG_001.heic'), Buffer.alloc(5000, 'H'));
    await fs.promises.writeFile(
      path.join(photosDerivatives, 'IMG_001_thumb.jpeg'),
      Buffer.alloc(1024, 'T')
    );

    const res = await scanMedia({
      scope: 'custom',
      customDir: tempRoot,
    });

    expect(res.imageCount).toBe(2); // sunset.jpg + IMG_001.heic (derivative skipped!)
    expect(res.videoCount).toBe(1); // beach.mov
    expect(res.items.length).toBe(3);
    expect(res.items.some((i) => i.name === 'IMG_001_thumb.jpeg')).toBe(false);
    expect(res.items.every((i) => /^\d{4}-\d{2}$/.test(i.yearMonth))).toBe(true);

    const videosOnly = await scanMedia({
      scope: 'custom',
      customDir: tempRoot,
      mediaType: 'video',
    });
    expect(videosOnly.items.length).toBe(1);
    expect(videosOnly.items[0].name).toBe('beach.mov');
  });
});

describe('cleanup history store', () => {
  it('records cleanup runs, persists across instances, and summarizes lifetime vs 30-day totals', async () => {
    const { CleanupHistoryStore } = await import('../electron/core/cleanupHistoryStore');
    const historyDir = path.join(tempRoot, 'cleanup-history');
    const store = new CleanupHistoryStore(historyDir);

    const now = 1_750_000_000_000;
    const fortyDaysAgo = now - 40 * 24 * 60 * 60 * 1000;
    const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;

    await store.record({
      timestamp: fortyDaysAgo,
      mode: 'trash',
      freedBytes: 500_000,
      deletedCount: 5,
      failedCount: 0,
    });
    await store.record({
      timestamp: fiveDaysAgo,
      mode: 'trash',
      freedBytes: 1_500_000,
      deletedCount: 12,
      failedCount: 1,
    });
    await store.record({
      timestamp: now - 1000,
      mode: 'permanent',
      freedBytes: 2_000_000,
      deletedCount: 8,
      failedCount: 0,
    });

    const reloaded = new CleanupHistoryStore(historyDir);
    const summary = await reloaded.getSummary(now);

    expect(summary.totalRuns).toBe(3);
    expect(summary.lifetimeFreedBytes).toBe(4_000_000);
    expect(summary.last30DaysFreedBytes).toBe(3_500_000);
    expect(summary.totalDeletedItems).toBe(25);
    expect(summary.recent.length).toBe(3);
    expect(summary.recent[0].mode).toBe('permanent');
    expect(summary.recent[0].freedBytes).toBe(2_000_000);
    expect(summary.recent[2].timestamp).toBe(fortyDaysAgo);
  });
});

describe('cleaner whitelist & protection guards', () => {
  it('matches exact & nested paths while excluding sibling prefixes, and blocks scanning & deletion', async () => {
    const { isWhitelistedPath } = await import('../electron/core/cleanerService');
    const cacheDir = path.join(tempRoot, 'wl-cache');
    const keepDir = path.join(cacheDir, 'keep');
    const keepSiblingDir = path.join(cacheDir, 'keep-extra');
    await fs.promises.mkdir(keepDir, { recursive: true });
    await fs.promises.mkdir(keepSiblingDir, { recursive: true });

    const keptFile = path.join(keepDir, 'important.dat');
    const siblingFile = path.join(keepSiblingDir, 'temp.dat');
    const looseFile = path.join(cacheDir, 'trash.log');
    await fs.promises.writeFile(keptFile, 'A'.repeat(2048));
    await fs.promises.writeFile(siblingFile, 'B'.repeat(1024));
    await fs.promises.writeFile(looseFile, 'C'.repeat(512));

    const whitelist = [keepDir];
    expect(isWhitelistedPath(keepDir, whitelist)).toBe(true);
    expect(isWhitelistedPath(keptFile, whitelist)).toBe(true);
    expect(isWhitelistedPath(keepSiblingDir, whitelist)).toBe(false);
    expect(isWhitelistedPath(siblingFile, whitelist)).toBe(false);
    expect(isWhitelistedPath(looseFile, whitelist)).toBe(false);

    // scanSingleRule must skip whitelisted directory while still returning non-whitelisted items
    const scanRes = await scanSingleRule(
      {
        id: 'wl-test-rule',
        name: 'Whitelist Test',
        description: 'Test whitelist skip',
        category: 'system',
        risk: 'safe',
        platforms: ['darwin', 'win32', 'linux'],
        paths: [cacheDir],
        cleanContentsOnly: true,
      },
      whitelist
    );
    expect(scanRes.entries.some((e) => e.path === keepDir)).toBe(false);
    expect(scanRes.entries.some((e) => e.path === keepSiblingDir)).toBe(true);
    expect(scanRes.entries.some((e) => e.path === looseFile)).toBe(true);

    // executeCleanup must refuse deleting whitelisted items or ancestors containing whitelisted items
    const trashed: string[] = [];
    const execRes = await executeCleanup(
      [keptFile, cacheDir, looseFile],
      'trash',
      async (p) => {
        trashed.push(p);
        await fs.promises.rm(p, { recursive: true, force: true });
      },
      whitelist
    );

    expect(execRes.deletedCount).toBe(1);
    expect(execRes.failed.length).toBe(2);
    expect(trashed).toEqual([looseFile]);
    expect(fs.existsSync(keptFile)).toBe(true);
    expect(fs.existsSync(looseFile)).toBe(false);
  });
});

describe('squarified disk treemap layout', () => {
  it('produces non-overlapping positive rectangles summing to container area', async () => {
    const { computeTreemapRects } = await import('../src/components/DiskTreemap');

    expect(computeTreemapRects([], 100, 100)).toEqual([]);
    expect(computeTreemapRects([{ id: 'z', size: 0 }], 100, 100)).toEqual([]);

    const items = [
      { id: 'a', size: 600 },
      { id: 'b', size: 300 },
      { id: 'c', size: 200 },
      { id: 'd', size: 120 },
      { id: 'e', size: 80 },
      { id: 'f', size: 50 },
      { id: 'g', size: 25 },
      { id: 'h', size: 10 },
    ];

    const W = 800;
    const H = 400;
    const rects = computeTreemapRects(items, W, H);

    expect(rects.length).toBe(items.length);

    let areaSum = 0;
    let percentSum = 0;
    const eps = 1e-6;

    for (const r of rects) {
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
      expect(r.x).toBeGreaterThanOrEqual(-eps);
      expect(r.y).toBeGreaterThanOrEqual(-eps);
      expect(r.x + r.width).toBeLessThanOrEqual(W + eps);
      expect(r.y + r.height).toBeLessThanOrEqual(H + eps);
      areaSum += r.width * r.height;
      percentSum += r.percent;
    }

    expect(areaSum).toBeCloseTo(W * H, 4);
    expect(percentSum).toBeCloseTo(100, 4);

    // Verify pairwise non-overlapping rectangles
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const separated =
          a.x + a.width <= b.x + eps ||
          b.x + b.width <= a.x + eps ||
          a.y + a.height <= b.y + eps ||
          b.y + b.height <= a.y + eps;
        expect(separated).toBe(true);
      }
    }
  });
});

describe('settings store pet opacity & snap-to-edge defaults/clamping', () => {
  it('exposes defaults and clamps petOpacity into [0.45, 1.0]', () => {
    expect(DEFAULT_SETTINGS.petOpacity).toBe(1);
    expect(DEFAULT_SETTINGS.petSnapToEdge).toBe(true);

    expect(clampPetOpacity(0.1)).toBe(PET_OPACITY_MIN);
    expect(clampPetOpacity(-2)).toBe(PET_OPACITY_MIN);
    expect(clampPetOpacity(1.5)).toBe(PET_OPACITY_MAX);
    expect(clampPetOpacity(Number.NaN)).toBe(PET_OPACITY_MAX);
    expect(clampPetOpacity('invalid')).toBe(PET_OPACITY_MAX);
    expect(clampPetOpacity(0.75)).toBe(0.75);
  });

  it('normalizes and persists petOpacity and petSnapToEdge across load/save', async () => {
    const store = new SettingsStore(tempRoot);

    // Fresh store returns defaults
    const initial = await store.load();
    expect(initial.petOpacity).toBe(1);
    expect(initial.petSnapToEdge).toBe(true);

    // Out-of-range save values get clamped on save & reload
    const savedLow = await store.save({
      ...initial,
      petOpacity: 0.12,
      petSnapToEdge: false,
    });
    expect(savedLow.petOpacity).toBe(0.45);
    expect(savedLow.petSnapToEdge).toBe(false);

    const reloadedLow = await store.load();
    expect(reloadedLow.petOpacity).toBe(0.45);
    expect(reloadedLow.petSnapToEdge).toBe(false);

    // Manually corrupted/out-of-range JSON on disk gets normalized on load
    await fs.promises.writeFile(
      path.join(tempRoot, 'settings.json'),
      JSON.stringify({ petOpacity: 4.2, petSnapToEdge: 'nope' }),
      'utf-8'
    );
    const reloadedHigh = await store.load();
    expect(reloadedHigh.petOpacity).toBe(1);
    expect(reloadedHigh.petSnapToEdge).toBe(true);
  });

  it('persists light, dark, dev, and system themes and normalizes invalid theme values', async () => {
    expect(normalizeTheme('light')).toBe('light');
    expect(normalizeTheme('dark')).toBe('dark');
    expect(normalizeTheme('dev')).toBe('dev');
    expect(normalizeTheme('system')).toBe('system');
    expect(normalizeTheme('midnight')).toBe(DEFAULT_SETTINGS.theme);
    expect(normalizeTheme(null)).toBe(DEFAULT_SETTINGS.theme);

    const store = new SettingsStore(tempRoot);
    const initial = await store.load();
    expect(initial.theme).toBe('light');

    for (const mode of ['system', 'dev', 'dark', 'light'] as const) {
      const saved = await store.save({ ...initial, theme: mode });
      expect(saved.theme).toBe(mode);
      const reloaded = await store.load();
      expect(reloaded.theme).toBe(mode);
    }

    // Corrupted theme value on disk should normalize cleanly back to default
    await fs.promises.writeFile(
      path.join(tempRoot, 'settings.json'),
      JSON.stringify({ theme: 'neon-pink', surfaceStyle: 'liquid-mercury' }),
      'utf-8'
    );
    const recovered = await store.load();
    expect(recovered.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(recovered.surfaceStyle).toBe('solid');
  });

  it('persists frosted, crystal, and solid surface styles and normalizes invalid values', async () => {
    expect(normalizeSurfaceStyle('frosted')).toBe('frosted');
    expect(normalizeSurfaceStyle('crystal')).toBe('crystal');
    expect(normalizeSurfaceStyle('solid')).toBe('solid');
    expect(normalizeSurfaceStyle('unknown')).toBe('solid');
    expect(normalizeSurfaceStyle(undefined)).toBe('solid');

    const store = new SettingsStore(tempRoot);
    const initial = await store.load();
    expect(initial.surfaceStyle).toBe('solid');

    for (const style of ['crystal', 'solid', 'frosted'] as const) {
      const saved = await store.save({ ...initial, surfaceStyle: style });
      expect(saved.surfaceStyle).toBe(style);
      const reloaded = await store.load();
      expect(reloaded.surfaceStyle).toBe(style);
    }

    expect(normalizeAccentColor('ocean')).toBe('ocean');
    expect(normalizeAccentColor('emerald')).toBe('emerald');
    expect(normalizeAccentColor('amber')).toBe('amber');
    expect(normalizeAccentColor('graphite')).toBe('graphite');
    expect(normalizeAccentColor('purple')).toBe('ocean');

    for (const accent of ['emerald', 'amber', 'graphite', 'ocean'] as const) {
      const saved = await store.save({ ...initial, accentColor: accent });
      expect(saved.accentColor).toBe(accent);
      const reloaded = await store.load();
      expect(reloaded.accentColor).toBe(accent);
    }
  });
});

describe('network diagnostics & connection capture', () => {
  it('validates host inputs strictly and rejects injection/flag attempts', () => {
    expect(validateHostInput('  github.com  ')).toBe('github.com');
    expect(validateHostInput('localhost')).toBe('localhost');
    expect(validateHostInput('1.1.1.1')).toBe('1.1.1.1');
    expect(validateHostInput('::1')).toBe('::1');
    expect(validateHostInput('[::1]')).toBe('::1');
    expect(validateHostInput('sub-1.example.co.uk')).toBe('sub-1.example.co.uk');

    expect(() => validateHostInput('')).toThrow();
    expect(() => validateHostInput('   ')).toThrow();
    expect(() => validateHostInput('-c 1 127.0.0.1')).toThrow();
    expect(() => validateHostInput('-t')).toThrow();
    expect(() => validateHostInput('github.com; rm -rf /')).toThrow();
    expect(() => validateHostInput('github.com && whoami')).toThrow();
    expect(() => validateHostInput('$(id).example.com')).toThrow();
    expect(() => validateHostInput('bad host.com')).toThrow();
    expect(() => validateHostInput('host\nname')).toThrow();
  });

  it('parses macOS lsof output for IPv4/IPv6 LISTEN, ESTABLISHED, UDP, and protected processes', () => {
    const sampleLsof = `
COMMAND       PID   USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
launchd         1   root   10u  IPv4 0x1111111111111111      0t0  TCP *:8080 (LISTEN)
node        24501 austin   22u  IPv6 0x2222222222222222      0t0  TCP [::1]:5173 (LISTEN)
node        24501 austin   23u  IPv4 0x2222222222222223      0t0  TCP 127.0.0.1:3000 (LISTEN)
Google\\x20Chrome 31020 austin 45u IPv4 0x3333333333333333    0t0  TCP 192.168.1.5:54321->140.82.113.4:443 (ESTABLISHED)
WindowServer  180  _window 14u  IPv4 0x4444444444444444      0t0  TCP 127.0.0.1:9001 (LISTEN)
rapportd      470 austin   16u  IPv4 0x5555555555555555      0t0  UDP *:3722
`;
    const items = parseMacLsofOutput(sampleLsof);
    expect(items.length).toBe(6);

    // LISTEN sorted before ESTABLISHED and UDP, ascending by localPort
    expect(items[0].state).toBe('LISTEN');
    expect(items[0].localPort).toBe(3000);
    expect(items[0].processName).toBe('node');
    expect(items[0].protected).toBe(false);

    const ipv6Listen = items.find((c) => c.localPort === 5173)!;
    expect(ipv6Listen.localAddress).toBe('::1');
    expect(ipv6Listen.state).toBe('LISTEN');

    const launchdListen = items.find((c) => c.pid === 1)!;
    expect(launchdListen.localAddress).toBe('*');
    expect(launchdListen.localPort).toBe(8080);
    expect(launchdListen.protected).toBe(true);

    const wsListen = items.find((c) => c.processName === 'WindowServer')!;
    expect(wsListen.protected).toBe(true);

    const chromeConn = items.find((c) => c.processName === 'Google Chrome')!;
    expect(chromeConn.state).toBe('ESTABLISHED');
    expect(chromeConn.localAddress).toBe('192.168.1.5');
    expect(chromeConn.localPort).toBe(54321);
    expect(chromeConn.remoteAddress).toBe('140.82.113.4');
    expect(chromeConn.remotePort).toBe(443);
    expect(chromeConn.protected).toBe(false);

    const udpItem = items.find((c) => c.protocol === 'UDP')!;
    expect(udpItem.localPort).toBe(3722);
    expect(udpItem.remotePort).toBeNull();
    expect(udpItem.state).toBe('UDP');
  });

  it('parses Windows netstat -ano output with TCP, UDP, IPv6, and PID process names', () => {
    const sampleNetstat = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       4
  TCP    127.0.0.1:3000         0.0.0.0:0              LISTENING       15200
  TCP    [::]:443               [::]:0                 LISTENING       888
  TCP    192.168.1.10:52344     140.82.113.4:443       ESTABLISHED     15200
  UDP    0.0.0.0:5353           *:*                                    24680
  UDP    [::]:5353              *:*                                    24680
`;
    const pidMap = new Map<number, string>([
      [4, 'System'],
      [888, 'lsass'],
      [15200, 'node'],
      [24680, 'chrome'],
    ]);

    const items = parseWindowsNetstatOutput(sampleNetstat, pidMap);
    expect(items.length).toBe(6);

    const sysConn = items.find((c) => c.pid === 4)!;
    expect(sysConn.state).toBe('LISTEN');
    expect(sysConn.processName).toBe('System');
    expect(sysConn.protected).toBe(true);

    const lsassConn = items.find((c) => c.pid === 888)!;
    expect(lsassConn.localAddress).toBe('::');
    expect(lsassConn.localPort).toBe(443);
    expect(lsassConn.protected).toBe(true);

    const nodeEst = items.find((c) => c.state === 'ESTABLISHED')!;
    expect(nodeEst.processName).toBe('node');
    expect(nodeEst.remoteAddress).toBe('140.82.113.4');
    expect(nodeEst.remotePort).toBe(443);
    expect(nodeEst.protected).toBe(false);

    const udpV6 = items.find((c) => c.protocol === 'UDP' && c.localAddress === '::')!;
    expect(udpV6.processName).toBe('chrome');
    expect(udpV6.localPort).toBe(5353);
    expect(udpV6.remotePort).toBeNull();
  });

  it('parses ping output across macOS, Windows English, Windows Chinese, and 100% loss', () => {
    const macPing = `
PING 1.1.1.1 (1.1.1.1): 56 data bytes
64 bytes from 1.1.1.1: icmp_seq=0 ttl=57 time=11.420 ms
--- 1.1.1.1 ping statistics ---
4 packets transmitted, 4 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 11.420/12.505/14.110/0.980 ms
`;
    const macParsed = parsePingOutput(macPing, 'darwin');
    expect(macParsed.reachable).toBe(true);
    expect(macParsed.transmitted).toBe(4);
    expect(macParsed.received).toBe(4);
    expect(macParsed.lossPercent).toBe(0);
    expect(macParsed.minMs).toBe(11.42);
    expect(macParsed.avgMs).toBe(12.51);
    expect(macParsed.maxMs).toBe(14.11);

    const winEnPing = `
Pinging 1.1.1.1 with 32 bytes of data:
Ping statistics for 1.1.1.1:
    Packets: Sent = 4, Received = 3, Lost = 1 (25% loss),
Approximate round trip times in milli-seconds:
    Minimum = 12ms, Maximum = 18ms, Average = 14ms
`;
    const winEnParsed = parsePingOutput(winEnPing, 'win32');
    expect(winEnParsed.reachable).toBe(true);
    expect(winEnParsed.transmitted).toBe(4);
    expect(winEnParsed.received).toBe(3);
    expect(winEnParsed.lossPercent).toBe(25);
    expect(winEnParsed.minMs).toBe(12);
    expect(winEnParsed.avgMs).toBe(14);
    expect(winEnParsed.maxMs).toBe(18);

    const winZhPing = `
1.1.1.1 的 Ping 统计信息:
    数据包: 已发送 = 4，已接收 = 4，丢失 = 0 (0% 丢失)，
往返行程的估计时间(以毫秒为单位):
    最短 = 10ms，最长 = 16ms，平均 = 13ms
`;
    const winZhParsed = parsePingOutput(winZhPing, 'win32');
    expect(winZhParsed.reachable).toBe(true);
    expect(winZhParsed.transmitted).toBe(4);
    expect(winZhParsed.received).toBe(4);
    expect(winZhParsed.lossPercent).toBe(0);
    expect(winZhParsed.minMs).toBe(10);
    expect(winZhParsed.avgMs).toBe(13);
    expect(winZhParsed.maxMs).toBe(16);

    const lossPing = `
--- 192.0.2.1 ping statistics ---
4 packets transmitted, 0 packets received, 100.0% packet loss
`;
    const lossParsed = parsePingOutput(lossPing, 'darwin');
    expect(lossParsed.reachable).toBe(false);
    expect(lossParsed.transmitted).toBe(4);
    expect(lossParsed.received).toBe(0);
    expect(lossParsed.lossPercent).toBe(100);
    expect(lossParsed.avgMs).toBeNull();
  });

  it('parses macOS scutil --proxy configuration', () => {
    const enabledProxy = parseMacScutilProxy(`
<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : localhost
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}
`);
    expect(enabledProxy.enabled).toBe(true);
    expect(enabledProxy.source).toBe('macos-scutil');
    expect(enabledProxy.httpProxy).toBe('http://127.0.0.1:7890');
    expect(enabledProxy.httpsProxy).toBe('http://127.0.0.1:7890');
    expect(enabledProxy.socksProxy).toBe('socks5://127.0.0.1:7891');
    expect(enabledProxy.bypassList).toEqual(['127.0.0.1', 'localhost']);

    const disabledProxy = parseMacScutilProxy(`
<dictionary> {
  HTTPEnable : 0
  HTTPSEnable : 0
  SOCKSEnable : 0
}
`);
    expect(disabledProxy.enabled).toBe(false);
    expect(disabledProxy.source).toBe('none');
  });

  it('collects live network environment and probes an ephemeral local TCP server', async () => {
    const env = await getNetworkEnvironment();
    expect(env.hostname.length).toBeGreaterThan(0);
    expect(env.interfaces.length).toBeGreaterThan(0);
    expect(Array.isArray(env.dnsServers)).toBe(true);
    expect(env.capturedAt).toBeGreaterThan(0);

    const server = net.createServer((socket) => {
      socket.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);

    try {
      const openResult = await probeTcpPort('127.0.0.1', port, 2000);
      expect(openResult.reachable).toBe(true);
      expect(openResult.resolvedIp).toBe('127.0.0.1');
      expect(openResult.latencyMs).not.toBeNull();
      expect(openResult.latencyMs!).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // After closing, probing the same port should cleanly report unreachable
    const closedResult = await probeTcpPort('127.0.0.1', port, 1500);
    expect(closedResult.reachable).toBe(false);
    expect(closedResult.latencyMs).toBeNull();
  });
});

describe('embedded terminal service, ANSI parser & presets', () => {
  it('parses ANSI colors, bold, reset and strips unknown CSI/OSC sequences', () => {
    const input =
      '\x1b]0;window-title\x07\x1b[2K\x1b[1;32mOK\x1b[0m plain \x1b[31mERR\x1b[39m \x1b[2mdim\x1b[0m';
    const segments = parseAnsiSegments(input);

    expect(segments.map((s) => s.text).join('')).toBe('OK plain ERR dim');
    expect(segments[0]).toEqual({ text: 'OK', color: '#4ade80', bold: true });
    expect(segments[1]).toEqual({ text: ' plain ' });
    expect(segments[2]).toEqual({ text: 'ERR', color: '#f87171' });
    expect(segments[3]).toEqual({ text: ' ' });
    expect(segments[4]).toEqual({ text: 'dim', dim: true });
  });

  it('parses standalone cd commands and delegates compound commands to shell', () => {
    expect(parseStandaloneCd('cd')).toEqual({ isCd: true, target: '~' });
    expect(parseStandaloneCd('cd ~/Downloads')).toEqual({ isCd: true, target: '~/Downloads' });
    expect(parseStandaloneCd('cd "dir with spaces"')).toEqual({
      isCd: true,
      target: 'dir with spaces',
    });
    expect(parseStandaloneCd('cd -')).toEqual({ isCd: true, target: '-' });
    expect(parseStandaloneCd('cd /tmp && ls')).toEqual({ isCd: false });
    expect(parseStandaloneCd('echo cd')).toEqual({ isCd: false });
  });

  it('returns curated cross-platform presets for both darwin and win32', () => {
    const macPresets = getDefaultTerminalPresets('darwin');
    const winPresets = getDefaultTerminalPresets('win32');

    expect(macPresets.length).toBeGreaterThanOrEqual(15);
    expect(winPresets.length).toBeGreaterThanOrEqual(15);

    for (const cat of ['system', 'network', 'dev', 'process'] as const) {
      expect(macPresets.some((p) => p.category === cat && p.builtin)).toBe(true);
      expect(winPresets.some((p) => p.category === cat && p.builtin)).toBe(true);
    }

    expect(macPresets.find((p) => p.id === 'builtin-disk-usage')?.command).toContain('df');
    expect(winPresets.find((p) => p.id === 'builtin-disk-usage')?.command).toContain('Get-PSDrive');
  });

  it('creates a terminal session, runs commands, persists cd, and closes cleanly', async () => {
    const outputs: TerminalOutputEvent[] = [];
    const exits: TerminalExitEvent[] = [];
    let waitExitResolve: ((ev: TerminalExitEvent) => void) | null = null;

    const service = new TerminalService({
      onOutput: (ev) => outputs.push(ev),
      onExit: (ev) => {
        exits.push(ev);
        if (waitExitResolve) {
          const fn = waitExitResolve;
          waitExitResolve = null;
          fn(ev);
        }
      },
    });

    const runAndWait = (sessionId: string, cmd: string) =>
      new Promise<TerminalExitEvent>((resolve, reject) => {
        waitExitResolve = resolve;
        const res = service.runCommand(sessionId, cmd);
        if (!res.ok) {
          waitExitResolve = null;
          reject(new Error(res.error || 'runCommand failed'));
        }
      });

    const subDir = path.join(tempRoot, 'sub folder');
    await fs.promises.mkdir(subDir, { recursive: true });

    try {
      const session = service.createSession(os.homedir());
      expect(session.sessionId).toBeTruthy();
      expect(session.running).toBe(false);

      // 1. Run echo command and verify output + exit 0 + no sentinel leakage
      const echoExit = await runAndWait(session.sessionId, 'echo TIDYDISK_TERM_OK');
      expect(echoExit.exitCode).toBe(0);
      const echoOut = outputs.map((o) => o.data).join('');
      expect(echoOut).toContain('TIDYDISK_TERM_OK');
      expect(echoOut).not.toContain('__TIDYDISK_CWD__');

      const canonical = (p: string) => {
        const resolved = fs.realpathSync.native(p);
        return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      };

      // 2. Standalone cd into tempRoot (handles spaces too)
      const cdExit = await runAndWait(session.sessionId, `cd "${subDir}"`);
      expect(cdExit.exitCode).toBe(0);
      expect(canonical(cdExit.cwd)).toBe(canonical(subDir));

      // 3. Subsequent pwd reflects updated cwd
      outputs.length = 0;
      const pwdCmd = process.platform === 'win32' ? '(Get-Location).Path' : 'pwd';
      const pwdExit = await runAndWait(session.sessionId, pwdCmd);
      expect(pwdExit.exitCode).toBe(0);
      const pwdOut = outputs.map((o) => o.data).join('').trim();
      expect(canonical(pwdOut)).toBe(canonical(subDir));
      expect(pwdOut).not.toContain('__TIDYDISK_CWD__');

      // 4. Close session cleanly
      service.closeSession(session.sessionId);
      expect(service.getSession(session.sessionId)).toBeNull();
    } finally {
      service.killAll();
    }
  });

  it('persists customTerminalCommands in SettingsStore', async () => {
    const store = new SettingsStore(tempRoot);
    const initial = await store.load();
    expect(initial.customTerminalCommands).toEqual([]);

    const saved = await store.save({
      ...initial,
      customTerminalCommands: [
        {
          id: 'custom-1',
          name: '查看 Node 版本',
          command: 'node -v',
          category: 'custom',
        },
      ],
    });
    expect(saved.customTerminalCommands).toHaveLength(1);
    expect(saved.customTerminalCommands?.[0].name).toBe('查看 Node 版本');
    expect(saved.customTerminalCommands?.[0].builtin).toBe(false);

    const reloaded = await store.load();
    expect(reloaded.customTerminalCommands).toHaveLength(1);
    expect(reloaded.customTerminalCommands?.[0].command).toBe('node -v');
  });

  it('completes single file, single directory (macOS/Windows sep), and spaces with quoting', async () => {
    await fs.promises.mkdir(path.join(tempRoot, 'Projects'), { recursive: true });
    await fs.promises.mkdir(path.join(tempRoot, 'My Folder'), { recursive: true });
    await fs.promises.writeFile(path.join(tempRoot, 'README.md'), '# hello');
    await fs.promises.writeFile(path.join(tempRoot, 'notes with spaces.txt'), 'hi');

    // Single file match (case-insensitive on darwin & win32)
    const fileRes = await completePathInDir(tempRoot, 'cat rea', 'darwin');
    expect(fileRes.completedInput).toBe('cat README.md');
    expect(fileRes.matches).toEqual([{ name: 'README.md', isDirectory: false }]);
    expect(fileRes.replacedPrefix).toBe('rea');

    // Single directory match appends '/' on darwin and '\' on win32
    const dirMac = await completePathInDir(tempRoot, 'cd proj', 'darwin');
    expect(dirMac.completedInput).toBe('cd Projects/');
    expect(dirMac.matches).toEqual([{ name: 'Projects', isDirectory: true }]);

    const dirWin = await completePathInDir(tempRoot, 'cd proj', 'win32');
    expect(dirWin.completedInput).toBe('cd Projects\\');
    expect(dirWin.matches).toEqual([{ name: 'Projects', isDirectory: true }]);

    // Spaces in directory/file names are automatically quoted
    const spacedDir = await completePathInDir(tempRoot, 'cd my', 'darwin');
    expect(spacedDir.completedInput).toBe('cd "My Folder/"');
    expect(spacedDir.matches).toEqual([{ name: 'My Folder', isDirectory: true }]);

    const spacedFile = await completePathInDir(tempRoot, 'cat "notes w', 'darwin');
    expect(spacedFile.completedInput).toBe('cat "notes with spaces.txt"');
    expect(spacedFile.matches).toEqual([{ name: 'notes with spaces.txt', isDirectory: false }]);

    // Tilde completion
    const tildeMac = await completePathInDir(tempRoot, 'cd ~', 'darwin');
    expect(tildeMac.completedInput).toBe('cd ~/');
    expect(tildeMac.matches).toEqual([{ name: '~', isDirectory: true }]);

    const tildeWin = await completePathInDir(tempRoot, 'cd ~', 'win32');
    expect(tildeWin.completedInput).toBe('cd ~\\');
  });

  it('computes longest common prefix for multiple matches, filters dotfiles, sorts dirs first, caps at 30, and handles missing dirs gracefully', async () => {
    await fs.promises.mkdir(path.join(tempRoot, 'report-dir'), { recursive: true });
    await fs.promises.writeFile(path.join(tempRoot, 'report-2026.pdf'), 'pdf');
    await fs.promises.writeFile(path.join(tempRoot, 'report-2025.txt'), 'txt');
    await fs.promises.writeFile(path.join(tempRoot, 'notes.txt'), 'notes');
    await fs.promises.writeFile(path.join(tempRoot, '.env'), 'SECRET=1');
    await fs.promises.writeFile(path.join(tempRoot, '.eslintrc'), '{}');

    // Multiple matches compute LCP ('report-') and sort directories before files
    const multi = await completePathInDir(tempRoot, 'ls rep', 'darwin');
    expect(multi.completedInput).toBe('ls report-');
    expect(multi.replacedPrefix).toBe('rep');
    expect(multi.matches.map((m) => m.name)).toEqual([
      'report-dir',
      'report-2025.txt',
      'report-2026.pdf',
    ]);
    expect(multi.matches[0].isDirectory).toBe(true);

    // Trailing space lists non-hidden entries only (dotfiles skipped), directories first
    const emptyToken = await completePathInDir(tempRoot, 'ls ', 'darwin');
    expect(emptyToken.completedInput).toBe('ls ');
    expect(emptyToken.matches.some((m) => m.name.startsWith('.'))).toBe(false);
    expect(emptyToken.matches.length).toBe(4);
    expect(emptyToken.matches[0]).toEqual({ name: 'report-dir', isDirectory: true });

    // Explicit dot prefix includes dotfiles
    const hiddenRes = await completePathInDir(tempRoot, 'cat .e', 'darwin');
    expect(hiddenRes.completedInput).toBe('cat .e');
    expect(hiddenRes.matches.map((m) => m.name)).toEqual(['.env', '.eslintrc']);

    const singleHidden = await completePathInDir(tempRoot, 'cat .en', 'darwin');
    expect(singleHidden.completedInput).toBe('cat .env');
    expect(singleHidden.matches).toEqual([{ name: '.env', isDirectory: false }]);

    // Non-existent path returns graceful empty result without throwing
    const missing = await completePathInDir(tempRoot, 'ls does-not-exist/abc', 'darwin');
    expect(missing).toEqual({
      completedInput: 'ls does-not-exist/abc',
      matches: [],
      replacedPrefix: 'does-not-exist/abc',
    });

    // Cap returned matches at 30 items
    const manyDir = path.join(tempRoot, 'many');
    await fs.promises.mkdir(manyDir, { recursive: true });
    for (let i = 0; i < 36; i++) {
      await fs.promises.writeFile(
        path.join(manyDir, `item-${String(i).padStart(2, '0')}.txt`),
        'x'
      );
    }
    const capped = await completePathInDir(manyDir, 'cat item', 'darwin');
    expect(capped.completedInput).toBe('cat item-');
    expect(capped.matches).toHaveLength(30);

    // TerminalService.completePath delegates using active session cwd and handles unknown session
    const service = new TerminalService();
    try {
      const sess = service.createSession(tempRoot);
      const viaService = await service.completePath(sess.sessionId, 'cat .en');
      expect(viaService.completedInput).toBe('cat .env');

      const unknownSess = await service.completePath('missing-id', 'ls foo');
      expect(unknownSess).toEqual({
        completedInput: 'ls foo',
        matches: [],
        replacedPrefix: '',
      });
    } finally {
      service.killAll();
    }
  });
});

describe('app icon service', () => {
  beforeEach(() => {
    clearAppIconMemoryCache();
  });

  it('returns undefined cleanly for non-existent app bundles and unsafe names on all platforms', async () => {
    const missingBundle = path.join(tempRoot, 'DoesNotExist.app');
    expect(await resolveMacAppIcnsPath(missingBundle)).toBeUndefined();
    expect(await extractMacAppIconDataUrl(missingBundle)).toBeUndefined();
    expect(
      await resolveAppIconDataUrl({ appPath: missingBundle, platform: 'darwin' })
    ).toBeUndefined();

    expect(findMacAppBundlePath('')).toBeUndefined();
    expect(findMacAppBundlePath('../Safari')).toBeUndefined();
    expect(findMacAppBundlePath('Applications/Safari')).toBeUndefined();
    expect(findMacAppBundlePath('foo\\bar')).toBeUndefined();
  });

  it('prefers app/icon .icns files when scanning Contents/Resources fallback', async () => {
    const fakeApp = path.join(tempRoot, 'Sample.app');
    const resourcesDir = path.join(fakeApp, 'Contents', 'Resources');
    await fs.promises.mkdir(resourcesDir, { recursive: true });
    await fs.promises.writeFile(path.join(resourcesDir, 'document.icns'), Buffer.alloc(4096, 1));
    await fs.promises.writeFile(path.join(resourcesDir, 'AppIcon.icns'), Buffer.alloc(1024, 2));

    const resolved = await resolveMacAppIcnsPath(fakeApp);
    expect(resolved).toBe(path.join(resourcesDir, 'AppIcon.icns'));
  });

  it('delegates and caches Windows .exe icon resolution cleanly', async () => {
    const fakeExe = path.join(tempRoot, 'DemoApp.exe');
    await fs.promises.writeFile(fakeExe, 'MZ');

    let calls = 0;
    const fakeDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const windowsGetFileIcon = async () => {
      calls += 1;
      return fakeDataUrl;
    };

    const first = await resolveAppIconDataUrl({
      appPath: fakeExe,
      appName: 'DemoApp',
      platform: 'win32',
      windowsGetFileIcon,
    });
    const second = await resolveAppIconDataUrl({
      appPath: fakeExe,
      appName: 'DemoApp',
      platform: 'win32',
      windowsGetFileIcon,
    });

    expect(first).toBe(fakeDataUrl);
    expect(second).toBe(fakeDataUrl);
    expect(calls).toBe(1);
  });

  it('extracts a real PNG app icon from an installed macOS .app bundle', async () => {
    if (process.platform !== 'darwin') {
      return;
    }

    const candidates = [
      '/System/Applications/Safari.app',
      '/Applications/Safari.app',
      '/System/Applications/Notes.app',
      '/System/Applications/Calculator.app',
      '/System/Library/CoreServices/Finder.app',
    ];
    const existingApp = candidates.find((p) => fs.existsSync(p));
    expect(existingApp).toBeTruthy();

    const icnsPath = await resolveMacAppIcnsPath(existingApp!);
    expect(icnsPath).toBeTruthy();
    expect(icnsPath!.toLowerCase().endsWith('.icns')).toBe(true);
    expect(fs.existsSync(icnsPath!)).toBe(true);

    const dataUrl = await extractMacAppIconDataUrl(existingApp!);
    expect(dataUrl).toBeTruthy();
    expect(dataUrl!.startsWith('data:image/png;base64,')).toBe(true);

    const base64Payload = dataUrl!.slice('data:image/png;base64,'.length);
    const pngBuffer = Buffer.from(base64Payload, 'base64');
    expect(pngBuffer.length).toBeGreaterThan(500);
    // PNG magic bytes: 0x89 0x50 0x4E 0x47 (\x89PNG)
    expect(pngBuffer[0]).toBe(0x89);
    expect(pngBuffer[1]).toBe(0x50);
    expect(pngBuffer[2]).toBe(0x4e);
    expect(pngBuffer[3]).toBe(0x47);

    // Verify resolveAppIconDataUrl returns the same valid icon and caches it
    const viaResolver = await resolveAppIconDataUrl({
      appPath: existingApp!,
      platform: 'darwin',
    });
    expect(viaResolver).toBe(dataUrl);
  });
});

describe('App Manager & Startup Service', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tidydisk-appmgr-test-'));
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('matchAppLeftoverName matches bundleId and appName accurately with zero false positives', () => {
    // Positive bundleId matches
    expect(matchAppLeftoverName('com.google.Chrome.plist', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('com.google.Chrome.savedState', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('UBF8T346G9.com.google.Chrome', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('com.tinyspeck.slackmacgap.ShipIt', 'Slack', 'com.tinyspeck.slackmacgap')).toBe(true);

    // Positive app name & compact form matches
    expect(matchAppLeftoverName('Google Chrome', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('GoogleChrome', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('google-chrome', 'Google Chrome', 'com.google.Chrome')).toBe(true);
    expect(matchAppLeftoverName('Slack Helper', 'Slack', 'com.tinyspeck.slackmacgap')).toBe(true);
    expect(matchAppLeftoverName('Notion', 'Notion', 'notion.id')).toBe(true);

    // Negative short or generic tokens
    expect(matchAppLeftoverName('App', 'App', undefined)).toBe(false);
    expect(matchAppLeftoverName('Application Support', 'App', undefined)).toBe(false);
    expect(matchAppLeftoverName('Pro', 'Pro', undefined)).toBe(false);
    expect(matchAppLeftoverName('Code', 'Code', undefined)).toBe(false);
    expect(matchAppLeftoverName('Notes', 'Notes', undefined)).toBe(false);
    expect(matchAppLeftoverName('ChromeDriver', 'Chrome', undefined)).toBe(false);
    expect(matchAppLeftoverName('.hidden-app', 'Google Chrome', 'com.google.Chrome')).toBe(false);

    // Apple system identifier protection
    expect(matchAppLeftoverName('com.apple.finder.plist', 'Google Chrome', 'com.google.Chrome')).toBe(false);
    expect(matchAppLeftoverName('com.apple.Chrome.plist', 'Google Chrome', 'com.google.Chrome')).toBe(false);
    expect(matchAppLeftoverName('com.apple.mail.plist', 'Mail', undefined)).toBe(false);
    expect(matchAppLeftoverName('com.apple.Safari.plist', 'Safari', 'com.apple.Safari')).toBe(true);
    expect(matchAppLeftoverName('com.apple.SafariBookmarksSyncAgent.plist', 'Safari', 'com.apple.Safari')).toBe(false);
  });

  it('scanAppLeftovers scans fixture library folders and computes sizes accurately', async () => {
    const supportDir = path.join(tmpDir, 'Application Support');
    const cachesDir = path.join(tmpDir, 'Caches');
    const prefsDir = path.join(tmpDir, 'Preferences');
    await fs.promises.mkdir(path.join(supportDir, 'Acme Studio'), { recursive: true });
    await fs.promises.mkdir(path.join(supportDir, 'OtherApp'), { recursive: true });
    await fs.promises.mkdir(path.join(cachesDir, 'com.acme.studio'), { recursive: true });
    await fs.promises.mkdir(prefsDir, { recursive: true });

    await fs.promises.writeFile(
      path.join(supportDir, 'Acme Studio', 'data.bin'),
      Buffer.alloc(4096, 1)
    );
    await fs.promises.writeFile(
      path.join(cachesDir, 'com.acme.studio', 'cache.bin'),
      Buffer.alloc(8192, 2)
    );
    await fs.promises.writeFile(
      path.join(prefsDir, 'com.acme.studio.plist'),
      Buffer.alloc(512, 3)
    );
    await fs.promises.writeFile(
      path.join(prefsDir, 'com.apple.finder.plist'),
      Buffer.alloc(1024, 4)
    );
    await fs.promises.writeFile(
      path.join(supportDir, 'OtherApp', 'keep.bin'),
      Buffer.alloc(2048, 5)
    );

    const result = await scanAppLeftovers(
      {
        id: '/Applications/Acme Studio.app',
        name: 'Acme Studio',
        bundleId: 'com.acme.studio',
        appPath: '/Applications/Acme Studio.app',
      },
      {
        baseDirs: [
          { dir: supportDir, category: 'support' },
          { dir: cachesDir, category: 'cache' },
          { dir: prefsDir, category: 'preferences' },
        ],
      }
    );

    expect(result.appId).toBe('/Applications/Acme Studio.app');
    expect(result.leftovers).toHaveLength(3);
    const names = result.leftovers.map((l) => l.name);
    expect(names).toContain('Acme Studio');
    expect(names).toContain('com.acme.studio');
    expect(names).toContain('com.acme.studio.plist');
    expect(names).not.toContain('OtherApp');
    expect(names).not.toContain('com.apple.finder.plist');
    expect(result.totalLeftoverBytes).toBeGreaterThanOrEqual(4096 + 8192 + 512);
    // Sorted by sizeBytes descending
    expect(result.leftovers[0].sizeBytes).toBeGreaterThanOrEqual(result.leftovers[1].sizeBytes);
    expect(result.leftovers[1].sizeBytes).toBeGreaterThanOrEqual(result.leftovers[2].sizeBytes);
  });

  it('parseLaunchAgentPlistJson parses enabled, disabled suffix, Disabled flag, and system scope', () => {
    const enabledItem = parseLaunchAgentPlistJson(
      {
        Label: 'com.raycast.macos.launcher',
        ProgramArguments: ['/Applications/Raycast.app/Contents/MacOS/Raycast', '--background'],
      },
      '/Users/tester/Library/LaunchAgents/com.raycast.macos.launcher.plist',
      'user'
    );
    expect(enabledItem).not.toBeNull();
    expect(enabledItem!.name).toBe('Raycast');
    expect(enabledItem!.label).toBe('com.raycast.macos.launcher');
    expect(enabledItem!.programPath).toBe('/Applications/Raycast.app/Contents/MacOS/Raycast');
    expect(enabledItem!.enabled).toBe(true);
    expect(enabledItem!.canToggle).toBe(true);
    expect(enabledItem!.canDelete).toBe(true);

    const disabledSuffixItem = parseLaunchAgentPlistJson(
      {
        Label: 'com.docker.helper',
        Program: '/usr/local/bin/docker-helper',
      },
      '/Users/tester/Library/LaunchAgents/com.docker.helper.plist.disabled',
      'user'
    );
    expect(disabledSuffixItem).not.toBeNull();
    expect(disabledSuffixItem!.enabled).toBe(false);
    expect(disabledSuffixItem!.name).toBe('docker helper');

    const disabledFlagItem = parseLaunchAgentPlistJson(
      {
        Label: 'org.example.sync',
        Disabled: true,
      },
      '/Library/LaunchAgents/org.example.sync.plist',
      'system'
    );
    expect(disabledFlagItem).not.toBeNull();
    expect(disabledFlagItem!.enabled).toBe(false);
    expect(disabledFlagItem!.canToggle).toBe(false);
    expect(disabledFlagItem!.canDelete).toBe(false);

    // Fallback label when plist JSON cannot be parsed
    const fallbackItem = parseLaunchAgentPlistJson(
      null,
      '/Users/tester/Library/LaunchAgents/io.custom.daemon.plist.disabled',
      'user'
    );
    expect(fallbackItem).not.toBeNull();
    expect(fallbackItem!.label).toBe('io.custom.daemon');
    expect(fallbackItem!.enabled).toBe(false);

    expect(deriveStartupDisplayName('com.vendor.tool', undefined)).toBe('vendor tool');
  });

  it('scanStartupItems reads fixture LaunchAgents directories and toggleStartupItem enforces safety guards', async () => {
    const userDir = path.join(tmpDir, 'UserLaunchAgents');
    const sysDir = path.join(tmpDir, 'SysLaunchAgents');
    await fs.promises.mkdir(userDir, { recursive: true });
    await fs.promises.mkdir(sysDir, { recursive: true });

    await fs.promises.writeFile(
      path.join(userDir, 'com.example.active.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.example.active</string><key>Program</key><string>/usr/bin/true</string></dict></plist>'
    );
    await fs.promises.writeFile(
      path.join(userDir, 'com.example.paused.plist.disabled'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.example.paused</string></dict></plist>'
    );
    await fs.promises.writeFile(
      path.join(sysDir, 'com.vendor.sys.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.vendor.sys</string></dict></plist>'
    );

    const items = await scanStartupItems({
      darwinDirs: [
        { dir: userDir, scope: 'user' },
        { dir: sysDir, scope: 'system' },
      ],
    });

    expect(items).toHaveLength(3);
    const active = items.find((i) => i.label === 'com.example.active');
    const paused = items.find((i) => i.label === 'com.example.paused');
    const sys = items.find((i) => i.label === 'com.vendor.sys');

    expect(active?.enabled).toBe(true);
    expect(active?.canToggle).toBe(true);
    expect(paused?.enabled).toBe(false);
    expect(sys?.scope).toBe('system');
    expect(sys?.canToggle).toBe(false);

    // Guard: system scope cannot be toggled
    const sysToggle = await toggleStartupItem(sys!, false);
    expect(sysToggle.ok).toBe(false);

    // Guard: path outside real ~/Library/LaunchAgents or Startup folder is rejected
    const outsideToggle = await toggleStartupItem(active!, false);
    expect(outsideToggle.ok).toBe(false);
  });

  it('parseWindowsRegistryUninstallJson and parseWindowsStartupJson parse PowerShell JSON cleanly', () => {
    const uninstallJson = JSON.stringify([
      {
        DisplayName: 'Visual Studio Code',
        DisplayVersion: '1.96.0',
        InstallLocation: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Microsoft VS Code',
        DisplayIcon: '"C:\\Users\\Alice\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",0',
        EstimatedSize: 420000,
        UninstallString: 'unins000.exe',
        InstallDate: '20260115',
        PSChildName: 'VSCode_is1',
      },
      {
        DisplayName: 'TidyDisk',
        DisplayVersion: '1.12.0',
        InstallLocation: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\TidyDisk',
        EstimatedSize: 150000,
        PSChildName: 'TidyDisk',
      },
      {
        DisplayName: 'Hidden System Component',
        SystemComponent: 1,
        PSChildName: 'HiddenSys',
      },
    ]);

    const apps = parseWindowsRegistryUninstallJson(uninstallJson);
    expect(apps).toHaveLength(2);
    const vscode = apps.find((a) => a.name === 'Visual Studio Code');
    const tidydisk = apps.find((a) => a.name === 'TidyDisk');

    expect(vscode).toBeDefined();
    expect(vscode!.sizeBytes).toBe(420000 * 1024);
    expect(vscode!.version).toBe('1.96.0');
    expect(vscode!.uninstallCommand).toBe('unins000.exe');
    expect(vscode!.modifiedAt).toBeGreaterThan(0);

    expect(tidydisk).toBeDefined();
    expect(tidydisk!.isSystemProtected).toBe(true);

    const startupJson = JSON.stringify({
      Name: 'OneDrive',
      Value: '"C:\\Users\\Alice\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe" /background',
      Enabled: true,
    });
    const startupItems = parseWindowsStartupJson(startupJson, 'user');
    expect(startupItems).toHaveLength(1);
    expect(startupItems[0].name).toBe('OneDrive');
    expect(startupItems[0].enabled).toBe(true);
    expect(startupItems[0].canToggle).toBe(true);
  });
});

describe('Quick Actions, Floating Pinned Screenshots & Command Palette', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tidydisk-qa-test-'));
  });

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('builds safe screenshot filenames and resolves default & custom screenshot dirs', () => {
    const fixedDate = new Date(2026, 11, 25, 13, 15, 9);
    const name = buildScreenshotFileName('area', fixedDate);
    expect(name).toMatch(/^TidyDisk_2026-12-25_13-15-09_area_[a-z0-9]+\.png$/);

    expect(resolveScreenshotDir('')).toBe(getDefaultScreenshotDir());
    expect(resolveScreenshotDir('~/Desktop')).toBe(path.join(os.homedir(), 'Desktop'));
    expect(resolveScreenshotDir(tmpDir)).toBe(path.resolve(tmpDir));
  });

  it('computes Retina-aware pinned window bounds, clamps oversized images, and scales cleanly', () => {
    const workArea = { x: 0, y: 25, width: 1440, height: 875 };

    // 2x Retina screenshot (1200x800 physical -> 600x400 logical)
    const normal = computePinnedWindowBounds(1200, 800, workArea, 2, 0);
    expect(normal.width).toBe(600);
    expect(normal.height).toBe(400);
    expect(normal.x).toBeGreaterThanOrEqual(workArea.x);
    expect(normal.y).toBeGreaterThanOrEqual(workArea.y);

    // Staggered second pin offsets cleanly
    const second = computePinnedWindowBounds(1200, 800, workArea, 2, 1);
    expect(second.x).toBe(normal.x + 26);
    expect(second.y).toBe(normal.y + 26);

    // Oversized 4K image clamps inside 82% of workArea preserving ratio
    const huge = computePinnedWindowBounds(3840, 2160, workArea, 1, 0);
    expect(huge.width).toBeLessThanOrEqual(Math.round(workArea.width * 0.82) + 1);
    expect(huge.height).toBeLessThanOrEqual(Math.round(workArea.height * 0.82) + 1);

    // Zoom clamping [0.25, 3]
    const zoomedOut = computeScaledPinSize(600, 400, 0.05, workArea);
    expect(zoomedOut.zoom).toBe(0.25);
    expect(zoomedOut.width).toBe(150);

    const zoomedIn = computeScaledPinSize(600, 400, 5, workArea);
    expect(zoomedIn.zoom).toBe(3);
    expect(zoomedIn.width).toBeLessThanOrEqual(Math.round(workArea.width * 0.94));
  });

  it('supports copy-ip and open-screenshots-dir quick actions safely without shell side-effects', async () => {
    let copied = '';
    const ipRes = await runSystemQuickAction('copy-ip', {
      copyText: (t) => {
        copied = t;
      },
    });
    const ips = getPrimaryLocalIpv4Addresses();
    if (ips.length > 0) {
      expect(ipRes.ok).toBe(true);
      expect(copied).toBe(ips[0].address);
    } else {
      expect(ipRes.ok).toBe(false);
    }

    const customShotDir = path.join(tmpDir, 'shots');
    let openedPath = '';
    const openRes = await runSystemQuickAction('open-screenshots-dir', {
      screenshotDir: customShotDir,
      openPath: async (p) => {
        openedPath = p;
        return '';
      },
    });
    expect(openRes.ok).toBe(true);
    expect(fs.existsSync(customShotDir)).toBe(true);
    expect(openedPath).toBe(customShotDir);
  });

  it('persists globalShortcutsEnabled and screenshotDir in SettingsStore and matches command palette queries', async () => {
    const store = new SettingsStore(tmpDir);
    const initial = await store.load();
    expect(initial.globalShortcutsEnabled).toBe(true);
    expect(initial.screenshotDir).toBe('');

    const saved = await store.save({
      ...initial,
      globalShortcutsEnabled: false,
      screenshotDir: '  /tmp/my-shots  ',
    });
    expect(saved.globalShortcutsEnabled).toBe(false);
    expect(saved.screenshotDir).toBe('/tmp/my-shots');

    const reloaded = await store.load();
    expect(reloaded.globalShortcutsEnabled).toBe(false);
    expect(reloaded.screenshotDir).toBe('/tmp/my-shots');

    // Command palette matching
    const pinCmd = {
      title: '区域截图并悬浮贴图',
      subtitle: '框选截图后直接置顶悬浮贴在屏幕',
      keywords: 'screenshot pin jietu xuanfu tietu 截图 贴图 悬浮',
    };
    expect(matchPaletteQuery(pinCmd, '截图 悬浮')).toBeGreaterThan(0);
    expect(matchPaletteQuery(pinCmd, 'pin')).toBeGreaterThan(0);
    expect(matchPaletteQuery(pinCmd, 'tietu')).toBeGreaterThan(0);
    expect(matchPaletteQuery(pinCmd, '不存在的命令')).toBe(0);
  });
});
