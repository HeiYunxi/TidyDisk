import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CornerDownLeft,
  Copy,
  Eraser,
  FileText,
  Folder,
  FolderOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Search,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from 'lucide-react';
import type {
  QuickDirectory,
  TerminalCommandCategory,
  TerminalCommandPreset,
  TerminalExitEvent,
  TerminalOutputEvent,
} from '../types/electron';
import { parseAnsiSegments } from '../utils/ansi';
import { useToast } from './ToastProvider';

export interface TerminalLaunchRequest {
  id: number;
  cwd?: string;
  command?: string;
  runImmediately?: boolean;
}

interface TerminalViewProps {
  isActive: boolean;
  customCommands: TerminalCommandPreset[];
  onSaveCustomCommands: (next: TerminalCommandPreset[]) => Promise<void> | void;
  quickDirs?: QuickDirectory[];
  launchRequest?: TerminalLaunchRequest | null;
  onConsumeLaunchRequest?: () => void;
}

interface OutputChunk {
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

interface CommandBlock {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  chunks: OutputChunk[];
  running: boolean;
  exitCode: number | null;
  signal: string | null;
  durationMs: number | null;
}

interface TerminalTabState {
  id: string;
  title: string;
  cwd: string;
  shell: string;
  running: boolean;
  blocks: CommandBlock[];
  historyIndex: number;
  draftInput: string;
}

interface CompletionCandidate {
  name: string;
  isDirectory: boolean;
}

type CategoryFilter = 'all' | TerminalCommandCategory;

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'system', label: '系统' },
  { id: 'network', label: '网络' },
  { id: 'dev', label: '开发' },
  { id: 'process', label: '进程' },
  { id: 'custom', label: '自定义' },
];

const MAX_BLOCKS_PER_TAB = 160;
const TERMINAL_HISTORY_KEY = 'tidydisk-terminal-history';
const TERMINAL_FONT_SIZE_KEY = 'tidydisk-terminal-font-size';
const MAX_HISTORY_ENTRIES = 100;
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 16;
const DEFAULT_FONT_SIZE = 13;

function loadPersistedHistory(): string[] {
  try {
    const raw = localStorage.getItem(TERMINAL_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim()) {
        if (!seen.has(item)) {
          seen.add(item);
          clean.push(item);
        }
      }
    }
    return clean.slice(-MAX_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

function savePersistedHistory(history: string[]): void {
  try {
    localStorage.setItem(
      TERMINAL_HISTORY_KEY,
      JSON.stringify(history.slice(-MAX_HISTORY_ENTRIES))
    );
  } catch {
    // Ignore storage failures
  }
}

function pushHistoryEntry(history: string[], cmd: string): string[] {
  const deduped = history.filter((item) => item !== cmd);
  return [...deduped, cmd].slice(-MAX_HISTORY_ENTRIES);
}

function loadPersistedFontSize(): number {
  try {
    const raw = localStorage.getItem(TERMINAL_FONT_SIZE_KEY);
    if (!raw) return DEFAULT_FONT_SIZE;
    const num = Number(raw);
    if (!Number.isFinite(num)) return DEFAULT_FONT_SIZE;
    return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(num)));
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

function shortenPath(fullPath: string, homeDir: string): string {
  if (!fullPath) return '~';
  if (
    homeDir &&
    (fullPath === homeDir ||
      fullPath.startsWith(`${homeDir}/`) ||
      fullPath.startsWith(`${homeDir}\\`))
  ) {
    return `~${fullPath.slice(homeDir.length)}`;
  }
  return fullPath;
}

function getShellName(shellPath: string): string {
  if (!shellPath) return 'shell';
  const parts = shellPath.split(/[\\/]/);
  return (parts[parts.length - 1] || shellPath).replace(/\.exe$/i, '');
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`;
}

function stripAnsiText(text: string): string {
  return parseAnsiSegments(text)
    .map((s) => s.text)
    .join('');
}

function applyCompletionCandidate(
  input: string,
  candidate: CompletionCandidate,
  isWin: boolean
): string {
  const sep = isWin ? '\\' : '/';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let inToken = false;
  let tokenStart = input.length;
  let quoteChar: '"' | "'" | null = null;
  let value = '';

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      if (!inToken) {
        inToken = true;
        tokenStart = i - 1;
        quoteChar = null;
        value = '';
      }
      value += ch;
      escaped = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else value += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === '\\' && !isWin && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          value += next;
          i++;
        } else {
          value += ch;
        }
      } else {
        value += ch;
      }
      continue;
    }
    if (/\s/.test(ch) || ch === ';' || ch === '|' || ch === '&') {
      inToken = false;
      tokenStart = i + 1;
      quoteChar = null;
      value = '';
      continue;
    }
    if (!inToken) {
      inToken = true;
      tokenStart = i;
      quoteChar = null;
      value = '';
    }
    if (ch === '\\' && !isWin) {
      escaped = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      if (value.length === 0 && quoteChar === null) quoteChar = "'";
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      if (value.length === 0 && quoteChar === null) quoteChar = '"';
      continue;
    }
    value += ch;
  }

  const prefix = inToken ? input.slice(0, tokenStart) : input;
  const lastSepIdx = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
  const dirPrefix = lastSepIdx !== -1 ? value.slice(0, lastSepIdx + 1) : '';
  const completedPath = `${dirPrefix}${candidate.name}${candidate.isDirectory ? sep : ''}`;

  const needsQuotes = /\s/.test(completedPath) || quoteChar !== null;
  let formatted = completedPath;
  if (needsQuotes) {
    if (quoteChar === "'" && !completedPath.includes("'")) {
      formatted = `'${completedPath}'`;
    } else {
      const esc = isWin ? completedPath : completedPath.replace(/"/g, '\\"');
      formatted = `"${esc}"`;
    }
  }
  return `${prefix}${formatted}`;
}

function countOccurrences(haystack: string, needleLower: string): number {
  if (!needleLower) return 0;
  const lower = haystack.toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = lower.indexOf(needleLower, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needleLower.length;
  }
  return count;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'ig'));
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="term-search-mark">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

const AnsiOutputText: React.FC<{ text: string; stream: 'stdout' | 'stderr' | 'system' }> =
  React.memo(({ text, stream }) => {
    const segments = useMemo(() => parseAnsiSegments(text), [text]);
    if (segments.length === 0) return null;

    return (
      <>
        {segments.map((seg, idx) => {
          const style: React.CSSProperties = {};
          if (seg.color) style.color = seg.color;
          if (seg.bold) style.fontWeight = 600;
          if (seg.dim) style.opacity = 0.72;
          const cls =
            !seg.color && stream === 'stderr'
              ? 'term-stream-stderr'
              : !seg.color && stream === 'system'
              ? 'term-stream-system'
              : undefined;
          return (
            <span key={idx} className={cls} style={style}>
              {seg.text}
            </span>
          );
        })}
      </>
    );
  });

export const TerminalView: React.FC<TerminalViewProps> = ({
  isActive,
  customCommands,
  onSaveCustomCommands,
  quickDirs = [],
  launchRequest = null,
  onConsumeLaunchRequest,
}) => {
  const toast = useToast();
  const isWin = window.tidyApi?.platform === 'win32';

  const [tabs, setTabs] = useState<TerminalTabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [sessionsReady, setSessionsReady] = useState<boolean>(false);
  const [inputValue, setInputValue] = useState<string>('');
  const [builtinPresets, setBuiltinPresets] = useState<TerminalCommandPreset[]>([]);
  const [commandHistory, setCommandHistory] = useState<string[]>(() => loadPersistedHistory());

  // Tab completion state
  const [completionMatches, setCompletionMatches] = useState<CompletionCandidate[]>([]);

  // Output search & font size state
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [fontSize, setFontSize] = useState<number>(() => loadPersistedFontSize());

  // Right presets panel state
  const [showPresets, setShowPresets] = useState<boolean>(true);
  const [presetCategory, setPresetCategory] = useState<CategoryFilter>('all');
  const [presetSearch, setPresetSearch] = useState<string>('');
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newCmdName, setNewCmdName] = useState<string>('');
  const [newCmdText, setNewCmdText] = useState<string>('');
  const [copiedFlag, setCopiedFlag] = useState<boolean>(false);

  const tabSeqRef = useRef<number>(1);
  const homeDirRef = useRef<string>('');
  const tabsRef = useRef<TerminalTabState[]>([]);
  const activeTabIdRef = useRef<string>('');
  const lastHandledRequestIdRef = useRef<number>(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const outputSearchInputRef = useRef<HTMLInputElement | null>(null);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0] || null,
    [tabs, activeTabId]
  );

  const availableQuickDirs = useMemo(
    () => quickDirs.filter((d) => d.exists).slice(0, 5),
    [quickDirs]
  );

  // Sync activeTabId if tabs change
  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === activeTabId)) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId]);

  // Persist font size
  useEffect(() => {
    try {
      localStorage.setItem(TERMINAL_FONT_SIZE_KEY, String(fontSize));
    } catch {
      // Ignore storage errors
    }
  }, [fontSize]);

  // Cmd/Ctrl+F opens output search when terminal view is active
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => {
          outputSearchInputRef.current?.focus();
          outputSearchInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive]);

  const recordHistory = useCallback((cmd: string) => {
    setCommandHistory((prev) => {
      const next = pushHistoryEntry(prev, cmd);
      savePersistedHistory(next);
      return next;
    });
  }, []);

  const createNewTab = useCallback(
    async (initialCwd?: string): Promise<{ sessionId: string; cwd: string } | null> => {
      try {
        const info = await window.tidyApi.terminalCreate(initialCwd);
        if (!homeDirRef.current && !initialCwd) {
          homeDirRef.current = info.cwd;
        }
        const seq = tabSeqRef.current++;
        const nextTab: TerminalTabState = {
          id: info.sessionId,
          title: `终端 ${seq}`,
          cwd: info.cwd,
          shell: info.shell,
          running: false,
          blocks: [],
          historyIndex: -1,
          draftInput: '',
        };
        setTabs((prev) => [...prev, nextTab]);
        setActiveTabId(info.sessionId);
        setInputValue('');
        setCompletionMatches([]);
        return { sessionId: info.sessionId, cwd: info.cwd };
      } catch (err) {
        toast.error(`新建终端失败：${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    },
    [toast]
  );

  // Initialize first session + presets + IPC event subscriptions
  useEffect(() => {
    let cancelled = false;

    void window.tidyApi
      .terminalGetPresets()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setBuiltinPresets(list);
        }
      })
      .catch(() => {
        // Ignore
      });

    void window.tidyApi
      .terminalCreate()
      .then((info) => {
        if (cancelled) {
          void window.tidyApi.terminalClose(info.sessionId);
          return;
        }
        homeDirRef.current = info.cwd;
        const seq = tabSeqRef.current++;
        setTabs([
          {
            id: info.sessionId,
            title: `终端 ${seq}`,
            cwd: info.cwd,
            shell: info.shell,
            running: false,
            blocks: [],
            historyIndex: -1,
            draftInput: '',
          },
        ]);
        setActiveTabId(info.sessionId);
        setSessionsReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setSessionsReady(true);
        }
      });

    const unsubOutput = window.tidyApi.onTerminalOutput((ev: TerminalOutputEvent) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== ev.sessionId) return tab;
          const blocks = [...tab.blocks];
          if (blocks.length === 0) {
            blocks.push({
              id: `blk-${ev.timestamp}`,
              command: '',
              cwd: tab.cwd,
              startedAt: ev.timestamp,
              chunks: [{ stream: ev.stream, text: ev.data }],
              running: tab.running,
              exitCode: null,
              signal: null,
              durationMs: null,
            });
          } else {
            const last = blocks[blocks.length - 1];
            const nextChunks = [...last.chunks];
            const tail = nextChunks[nextChunks.length - 1];
            if (tail && tail.stream === ev.stream) {
              nextChunks[nextChunks.length - 1] = {
                stream: tail.stream,
                text: tail.text + ev.data,
              };
            } else {
              nextChunks.push({ stream: ev.stream, text: ev.data });
            }
            blocks[blocks.length - 1] = { ...last, chunks: nextChunks };
          }
          return { ...tab, blocks };
        })
      );
    });

    const unsubExit = window.tidyApi.onTerminalExit((ev: TerminalExitEvent) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== ev.sessionId) return tab;
          const blocks = [...tab.blocks];
          if (blocks.length > 0) {
            const last = blocks[blocks.length - 1];
            blocks[blocks.length - 1] = {
              ...last,
              running: false,
              exitCode: ev.exitCode,
              signal: ev.signal,
              durationMs: ev.durationMs,
            };
          }
          return {
            ...tab,
            cwd: ev.cwd || tab.cwd,
            running: false,
            blocks,
          };
        })
      );
    });

    return () => {
      cancelled = true;
      unsubOutput();
      unsubExit();
      for (const tab of tabsRef.current) {
        void window.tidyApi.terminalClose(tab.id);
      }
    };
  }, []);

  // Auto-scroll terminal viewport to bottom when active tab output updates (skip while searching)
  const activeBlocksCount = activeTab?.blocks.length ?? 0;
  const lastBlockChunkLen =
    activeTab && activeTab.blocks.length > 0
      ? activeTab.blocks[activeTab.blocks.length - 1].chunks.reduce(
          (sum, c) => sum + c.text.length,
          0
        )
      : 0;
  const activeTabRunning = activeTab?.running ?? false;

  useEffect(() => {
    if (searchQuery.trim()) return;
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeTabId, activeBlocksCount, lastBlockChunkLen, activeTabRunning, searchQuery]);

  // Focus input when tab becomes visible or switched
  useEffect(() => {
    if (isActive && activeTabId && !searchOpen) {
      inputRef.current?.focus();
    }
  }, [isActive, activeTabId, searchOpen]);

  const handleCloseTab = useCallback(
    async (tabId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      if (tabsRef.current.length <= 1) return;
      await window.tidyApi.terminalClose(tabId);
      setCompletionMatches([]);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId && remaining.length > 0) {
          const nextIdx = Math.min(idx, remaining.length - 1);
          setActiveTabId(remaining[nextIdx].id);
        }
        return remaining;
      });
    },
    [activeTabId]
  );

  const handleClearActive = useCallback(() => {
    if (!activeTab) return;
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTab.id ? { ...t, blocks: [] } : t))
    );
  }, [activeTab]);

  const switchSessionCwd = useCallback(
    async (sessionId: string, targetDir: string, printNotice = true): Promise<string | null> => {
      try {
        const updated = await window.tidyApi.terminalSetCwd(sessionId, targetDir);
        const display = shortenPath(updated.cwd, homeDirRef.current);
        const noticeBlock: CommandBlock = {
          id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          command: '',
          cwd: updated.cwd,
          startedAt: Date.now(),
          chunks: [{ stream: 'system', text: `cd ${display}\n` }],
          running: false,
          exitCode: 0,
          signal: null,
          durationMs: null,
        };
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== sessionId) return t;
            const nextBlocks = printNotice
              ? [...t.blocks.slice(-(MAX_BLOCKS_PER_TAB - 1)), noticeBlock]
              : t.blocks;
            return { ...t, cwd: updated.cwd, blocks: nextBlocks };
          })
        );
        setCompletionMatches([]);
        return updated.cwd;
      } catch (err) {
        toast.error(`切换目录失败：${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    },
    [toast]
  );

  const executeCommand = useCallback(
    async (rawCommand: string, targetTabId?: string, overrideCwd?: string) => {
      const resolvedId = targetTabId || activeTabIdRef.current;
      const tab = tabsRef.current.find((t) => t.id === resolvedId) || tabsRef.current[0];
      if (!tab) return;

      const trimmed = rawCommand.trim();
      if (!trimmed) return;

      if (tab.running) {
        toast.warning('当前终端有命令正在运行，请先停止或新建标签页');
        return;
      }

      setCompletionMatches([]);
      recordHistory(trimmed);

      if (trimmed === 'clear' || trimmed === 'cls') {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id ? { ...t, blocks: [], historyIndex: -1, draftInput: '' } : t
          )
        );
        return;
      }

      const blockId = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newBlock: CommandBlock = {
        id: blockId,
        command: trimmed,
        cwd: overrideCwd || tab.cwd,
        startedAt: Date.now(),
        chunks: [],
        running: true,
        exitCode: null,
        signal: null,
        durationMs: null,
      };

      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tab.id) return t;
          const nextBlocks = [...t.blocks.slice(-(MAX_BLOCKS_PER_TAB - 1)), newBlock];
          return {
            ...t,
            running: true,
            blocks: nextBlocks,
            historyIndex: -1,
            draftInput: '',
          };
        })
      );

      const res = await window.tidyApi.terminalRun(tab.id, trimmed);
      if (!res.ok) {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== tab.id) return t;
            const blocks = t.blocks.map((b) =>
              b.id === blockId
                ? {
                    ...b,
                    running: false,
                    exitCode: 1,
                    durationMs: Date.now() - b.startedAt,
                    chunks: [
                      ...b.chunks,
                      { stream: 'stderr' as const, text: `${res.error || '执行失败'}\n` },
                    ],
                  }
                : b
            );
            return { ...t, running: false, blocks };
          })
        );
      }
    },
    [recordHistory, toast]
  );

  // Handle cross-module incoming launch requests
  useEffect(() => {
    if (!sessionsReady || !launchRequest) return;
    if (launchRequest.id === lastHandledRequestIdRef.current) return;
    lastHandledRequestIdRef.current = launchRequest.id;

    const req = launchRequest;
    onConsumeLaunchRequest?.();

    const runLaunch = async () => {
      const current =
        tabsRef.current.find((t) => t.id === activeTabIdRef.current) || tabsRef.current[0] || null;

      let targetSessionId: string | null = null;
      let resolvedCwd: string | undefined = req.cwd;

      if (!current || current.running) {
        const created = await createNewTab(req.cwd);
        if (!created) return;
        targetSessionId = created.sessionId;
        resolvedCwd = created.cwd;
        if (req.cwd) {
          const display = shortenPath(created.cwd, homeDirRef.current);
          const noticeBlock: CommandBlock = {
            id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            command: '',
            cwd: created.cwd,
            startedAt: Date.now(),
            chunks: [{ stream: 'system', text: `cd ${display}\n` }],
            running: false,
            exitCode: 0,
            signal: null,
            durationMs: null,
          };
          setTabs((prev) =>
            prev.map((t) =>
              t.id === created.sessionId ? { ...t, blocks: [...t.blocks, noticeBlock] } : t
            )
          );
        }
      } else {
        targetSessionId = current.id;
        resolvedCwd = current.cwd;
        if (req.cwd) {
          const nextCwd = await switchSessionCwd(current.id, req.cwd, true);
          if (nextCwd) {
            resolvedCwd = nextCwd;
          }
        }
      }

      if (!targetSessionId) return;

      if (req.command && req.command.trim()) {
        if (req.runImmediately) {
          setInputValue('');
          await executeCommand(req.command, targetSessionId, resolvedCwd);
        } else {
          setInputValue(req.command);
        }
      }

      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    };

    void runLaunch();
  }, [sessionsReady, launchRequest, onConsumeLaunchRequest, createNewTab, switchSessionCwd, executeCommand]);

  const handleSendStdin = useCallback(
    async (line: string) => {
      if (!activeTab || !activeTab.running) return;
      const ok = await window.tidyApi.terminalStdin(activeTab.id, `${line}\n`);
      if (ok) {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== activeTab.id || t.blocks.length === 0) return t;
            const blocks = [...t.blocks];
            const last = blocks[blocks.length - 1];
            blocks[blocks.length - 1] = {
              ...last,
              chunks: [...last.chunks, { stream: 'system', text: `↳ ${line}\n` }],
            };
            return { ...t, blocks };
          })
        );
      }
    },
    [activeTab]
  );

  const handleInterrupt = useCallback(async () => {
    if (!activeTab || !activeTab.running) return;
    await window.tidyApi.terminalInterrupt(activeTab.id);
  }, [activeTab]);

  const handleSwitchQuickDir = useCallback(
    async (dirPath: string) => {
      if (!activeTab) return;
      if (activeTab.running) {
        toast.warning('命令执行中，无法切换目录');
        return;
      }
      await switchSessionCwd(activeTab.id, dirPath, true);
      inputRef.current?.focus();
    },
    [activeTab, switchSessionCwd, toast]
  );

  const handleBrowseFolder = useCallback(async () => {
    if (!activeTab) return;
    if (activeTab.running) {
      toast.warning('命令执行中，无法切换目录');
      return;
    }
    const picked = await window.tidyApi.selectFolder(activeTab.cwd);
    if (!picked) return;
    await switchSessionCwd(activeTab.id, picked, true);
    inputRef.current?.focus();
  }, [activeTab, switchSessionCwd, toast]);

  const handleCopyOutput = useCallback(async () => {
    if (!activeTab || activeTab.blocks.length === 0) {
      toast.info('当前终端暂无输出');
      return;
    }
    const plain = activeTab.blocks
      .map((blk) => {
        const header = blk.command ? `$ ${blk.command}` : '';
        const body = blk.chunks.map((c) => stripAnsiText(c.text)).join('');
        if (header && body) return `${header}\n${body}`;
        return header || body;
      })
      .filter(Boolean)
      .join('\n\n');

    try {
      await navigator.clipboard.writeText(plain);
      setCopiedFlag(true);
      setTimeout(() => setCopiedFlag(false), 1400);
      toast.success('已复制终端输出');
    } catch {
      toast.error('复制失败');
    }
  }, [activeTab, toast]);

  const handleTabComplete = useCallback(async () => {
    if (!activeTab || activeTab.running) return;
    try {
      const res = await window.tidyApi.completeTerminalInput(activeTab.id, inputValue);
      if (res.matches.length === 0) {
        setCompletionMatches([]);
        return;
      }
      setInputValue(res.completedInput);
      if (res.matches.length === 1) {
        setCompletionMatches([]);
      } else {
        setCompletionMatches(res.matches);
      }
    } catch {
      setCompletionMatches([]);
    }
  }, [activeTab, inputValue]);

  const handlePickCompletion = useCallback(
    (candidate: CompletionCandidate) => {
      setInputValue((prev) => applyCompletionCandidate(prev, candidate, isWin));
      setCompletionMatches([]);
      inputRef.current?.focus();
    },
    [isWin]
  );

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!activeTab) return;

    if (e.key === 'Tab' && !activeTab.running) {
      e.preventDefault();
      void handleTabComplete();
      return;
    }

    if (e.key === 'Escape' && completionMatches.length > 0) {
      e.preventDefault();
      setCompletionMatches([]);
      return;
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      const selection = window.getSelection()?.toString();
      if (selection) return;
      e.preventDefault();
      if (activeTab.running) {
        void handleInterrupt();
      } else if (inputValue) {
        setInputValue('');
        setCompletionMatches([]);
      }
      return;
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      handleClearActive();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      setCompletionMatches([]);
      if (activeTab.running) {
        const payload = inputValue;
        setInputValue('');
        void handleSendStdin(payload);
      } else {
        const cmd = inputValue;
        setInputValue('');
        void executeCommand(cmd);
      }
      return;
    }

    if (!activeTab.running && e.key === 'ArrowUp') {
      if (commandHistory.length === 0) return;
      e.preventDefault();
      setCompletionMatches([]);
      const nextIdx =
        activeTab.historyIndex === -1
          ? commandHistory.length - 1
          : Math.max(0, activeTab.historyIndex - 1);
      const nextDraft = activeTab.historyIndex === -1 ? inputValue : activeTab.draftInput;
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id ? { ...t, historyIndex: nextIdx, draftInput: nextDraft } : t
        )
      );
      setInputValue(commandHistory[nextIdx] || '');
      return;
    }

    if (!activeTab.running && e.key === 'ArrowDown') {
      if (activeTab.historyIndex === -1) return;
      e.preventDefault();
      setCompletionMatches([]);
      if (activeTab.historyIndex >= commandHistory.length - 1) {
        const restored = activeTab.draftInput;
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, historyIndex: -1 } : t))
        );
        setInputValue(restored);
      } else {
        const nextIdx = activeTab.historyIndex + 1;
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, historyIndex: nextIdx } : t))
        );
        setInputValue(commandHistory[nextIdx] || '');
      }
    }
  };

  const handleViewportClick = () => {
    const selected = window.getSelection()?.toString();
    if (!selected) {
      inputRef.current?.focus();
    }
  };

  // Search filtering & match count computation
  const outputSearchResult = useMemo(() => {
    const blocks = activeTab?.blocks || [];
    const q = searchQuery.trim();
    if (!q) {
      return {
        filtering: false,
        matchCount: 0,
        filteredBlocks: blocks.map((block) => ({ block, matchedLines: null as string[] | null })),
      };
    }

    const qLower = q.toLowerCase();
    let totalMatches = 0;
    const filteredBlocks: Array<{ block: CommandBlock; matchedLines: string[] }> = [];

    for (const block of blocks) {
      const cmdMatches = block.command ? countOccurrences(block.command, qLower) : 0;
      const plainOutput = block.chunks.map((c) => stripAnsiText(c.text)).join('');
      const allLines = plainOutput ? plainOutput.split(/\r?\n/) : [];
      const matchedLines: string[] = [];
      let outputMatches = 0;

      for (const line of allLines) {
        const c = countOccurrences(line, qLower);
        if (c > 0) {
          matchedLines.push(line);
          outputMatches += c;
        }
      }

      if (cmdMatches > 0 || outputMatches > 0) {
        totalMatches += cmdMatches + outputMatches;
        filteredBlocks.push({ block, matchedLines });
      }
    }

    return {
      filtering: true,
      matchCount: totalMatches,
      filteredBlocks,
    };
  }, [activeTab?.blocks, searchQuery]);

  const allPresets = useMemo<TerminalCommandPreset[]>(
    () => [
      ...customCommands.map((c) => ({
        ...c,
        category: c.category || ('custom' as const),
        builtin: false,
      })),
      ...builtinPresets,
    ],
    [customCommands, builtinPresets]
  );

  const filteredPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase();
    return allPresets.filter((item) => {
      if (presetCategory === 'custom') {
        if (item.builtin) return false;
      } else if (presetCategory !== 'all') {
        if (item.category !== presetCategory) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.command.toLowerCase().includes(q)
      );
    });
  }, [allPresets, presetCategory, presetSearch]);

  const handleAddCustomCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCmdName.trim();
    const command = newCmdText.trim();
    if (!name || !command) {
      toast.warning('请填写名称和命令');
      return;
    }
    const created: TerminalCommandPreset = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      command,
      category: 'custom',
      builtin: false,
    };
    await onSaveCustomCommands([created, ...customCommands]);
    setNewCmdName('');
    setNewCmdText('');
    setShowAddForm(false);
    if (presetCategory !== 'all' && presetCategory !== 'custom') {
      setPresetCategory('custom');
    }
    toast.success('已添加常用命令');
  };

  const handleDeleteCustomCommand = async (id: string) => {
    await onSaveCustomCommands(customCommands.filter((c) => c.id !== id));
    toast.info('已删除命令');
  };

  const handleFillPreset = (command: string) => {
    setInputValue(command);
    setCompletionMatches([]);
    inputRef.current?.focus();
  };

  const handleRunPreset = (command: string) => {
    setInputValue('');
    setCompletionMatches([]);
    void executeCommand(command);
    inputRef.current?.focus();
  };

  const displayCwd = activeTab ? shortenPath(activeTab.cwd, homeDirRef.current) : '~';
  const shellLabel = activeTab ? getShellName(activeTab.shell) : 'shell';

  return (
    <div className="term-workspace">
      {/* Left Main Console */}
      <section className="term-console" aria-label="终端控制台">
        {/* Top Compact Tab Strip */}
        <div className="term-tabbar">
          <div className="term-tabs-list" role="tablist">
            {tabs.map((tab) => {
              const isCurrent = tab.id === activeTab?.id;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isCurrent}
                  className={`term-tab ${isCurrent ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTabId(tab.id);
                    setCompletionMatches([]);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveTabId(tab.id);
                      setCompletionMatches([]);
                    }
                  }}
                >
                  <span
                    className={`term-tab-dot ${tab.running ? 'running' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="term-tab-title">{tab.title}</span>
                  {tabs.length > 1 && (
                    <button
                      type="button"
                      className="term-tab-close"
                      title="关闭标签页"
                      aria-label={`关闭 ${tab.title}`}
                      onClick={(e) => void handleCloseTab(tab.id, e)}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="term-tab-add"
              title="新建终端标签页"
              aria-label="新建终端标签页"
              onClick={() => void createNewTab(activeTab?.cwd)}
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="term-toolbar">
            {activeTab?.running && (
              <button
                type="button"
                className="term-tool-btn term-tool-danger"
                title="停止当前命令 (Ctrl+C)"
                onClick={() => void handleInterrupt()}
              >
                <Square size={12} />
                <span>停止</span>
              </button>
            )}

            <button
              type="button"
              className={`term-tool-btn term-tool-icon ${searchOpen ? 'active' : ''}`}
              title={`搜索输出 (${isWin ? 'Ctrl+F' : '⌘F'})`}
              aria-label="搜索输出"
              onClick={() => {
                setSearchOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    requestAnimationFrame(() => {
                      outputSearchInputRef.current?.focus();
                      outputSearchInputRef.current?.select();
                    });
                  } else {
                    setSearchQuery('');
                    inputRef.current?.focus();
                  }
                  return next;
                });
              }}
            >
              <Search size={13} />
            </button>

            <div className="term-font-group" role="group" aria-label="终端字号">
              <button
                type="button"
                className="term-font-btn mono"
                title={`缩小字体 (${fontSize}px)`}
                aria-label="缩小字体"
                disabled={fontSize <= MIN_FONT_SIZE}
                onClick={() => setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1))}
              >
                A-
              </button>
              <button
                type="button"
                className="term-font-btn mono"
                title={`放大字体 (${fontSize}px)`}
                aria-label="放大字体"
                disabled={fontSize >= MAX_FONT_SIZE}
                onClick={() => setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1))}
              >
                A+
              </button>
            </div>

            <button
              type="button"
              className="term-tool-btn"
              title="清屏 (Ctrl+L)"
              disabled={!activeTab || activeTab.blocks.length === 0}
              onClick={handleClearActive}
            >
              <Eraser size={13} />
              <span>清屏</span>
            </button>

            <button
              type="button"
              className="term-tool-btn"
              title="复制全部输出"
              disabled={!activeTab || activeTab.blocks.length === 0}
              onClick={() => void handleCopyOutput()}
            >
              {copiedFlag ? <Check size={13} /> : <Copy size={13} />}
              <span>复制输出</span>
            </button>

            <button
              type="button"
              className={`term-tool-btn term-tool-icon ${showPresets ? 'active' : ''}`}
              title={showPresets ? '收起常用命令' : '展开常用命令'}
              aria-label={showPresets ? '收起常用命令' : '展开常用命令'}
              onClick={() => setShowPresets((v) => !v)}
            >
              {showPresets ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            </button>
          </div>
        </div>

        {/* Working Directory Bar + Quick Directory Switcher */}
        <div className="term-cwd-bar">
          <div className="term-cwd-left">
            <button
              type="button"
              className="term-cwd-pill mono"
              title={activeTab?.cwd || '~'}
              disabled={!activeTab || activeTab.running}
              onClick={() => void handleBrowseFolder()}
            >
              <Folder size={13} />
              <span className="term-cwd-text">{displayCwd}</span>
            </button>

            <div className="term-quickdirs" role="group" aria-label="快捷目录">
              {availableQuickDirs.map((dir) => {
                const isCurrentDir = activeTab?.cwd === dir.path;
                return (
                  <button
                    key={dir.id}
                    type="button"
                    className={`term-quickdir-chip ${isCurrentDir ? 'active' : ''}`}
                    title={`切换到 ${dir.path}`}
                    disabled={!activeTab || activeTab.running}
                    onClick={() => void handleSwitchQuickDir(dir.path)}
                  >
                    {dir.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="term-quickdir-chip term-quickdir-browse"
                title="浏览选择目录"
                aria-label="浏览选择目录"
                disabled={!activeTab || activeTab.running}
                onClick={() => void handleBrowseFolder()}
              >
                <FolderOpen size={12} />
              </button>
            </div>
          </div>

          <div className="term-cwd-meta">
            {activeTab?.running && (
              <span className="term-status-badge running">
                <span className="term-status-pulse" />
                运行中
              </span>
            )}
            <span className="term-shell-badge mono">{shellLabel}</span>
          </div>
        </div>

        {/* Toggleable Output Search Bar */}
        {searchOpen && (
          <div className="term-output-search-bar">
            <Search size={13} className="term-output-search-icon" aria-hidden="true" />
            <input
              ref={outputSearchInputRef}
              type="text"
              className="term-output-search-input mono"
              placeholder="搜索输出内容..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSearchQuery('');
                  setSearchOpen(false);
                  inputRef.current?.focus();
                }
              }}
            />
            {searchQuery.trim() && (
              <span className="term-output-search-count mono">
                {outputSearchResult.matchCount} 处匹配
              </span>
            )}
            {searchQuery && (
              <button
                type="button"
                className="term-output-search-btn"
                title="清空搜索词"
                aria-label="清空搜索词"
                onClick={() => {
                  setSearchQuery('');
                  outputSearchInputRef.current?.focus();
                }}
              >
                <Eraser size={12} />
              </button>
            )}
            <button
              type="button"
              className="term-output-search-btn"
              title="关闭搜索 (Esc)"
              aria-label="关闭搜索"
              onClick={() => {
                setSearchQuery('');
                setSearchOpen(false);
                inputRef.current?.focus();
              }}
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Dark Carbon Terminal Viewport */}
        <div
          ref={viewportRef}
          className="term-viewport"
          style={{ fontSize: `${fontSize}px` }}
          onClick={handleViewportClick}
        >
          {!activeTab || activeTab.blocks.length === 0 ? (
            <div className="term-empty mono">
              <TerminalIcon size={15} />
              <span>{displayCwd}</span>
              <span className="term-empty-sep">·</span>
              <span>{shellLabel}</span>
            </div>
          ) : outputSearchResult.filtering && outputSearchResult.filteredBlocks.length === 0 ? (
            <div className="term-empty mono">
              <Search size={14} />
              <span>未找到包含 “{searchQuery.trim()}” 的输出</span>
            </div>
          ) : (
            outputSearchResult.filteredBlocks.map(({ block, matchedLines }) => {
              const blockCwd = shortenPath(block.cwd, homeDirRef.current);
              const isSuccess = block.exitCode === 0 && !block.signal;
              const isInterrupted = Boolean(block.signal);

              return (
                <div key={block.id} className="term-block">
                  {block.command && (
                    <div className="term-block-header">
                      <div className="term-block-cmd mono">
                        <span className="term-prompt-sigil">$</span>
                        <span className="term-block-cwd" title={block.cwd}>
                          {blockCwd}
                        </span>
                        <span className="term-block-cmd-text">
                          {outputSearchResult.filtering
                            ? renderHighlightedText(block.command, searchQuery)
                            : block.command}
                        </span>
                      </div>

                      <div className="term-block-meta mono">
                        {block.running ? (
                          <span className="term-exit-pill running">...</span>
                        ) : (
                          <>
                            {block.durationMs !== null && (
                              <span className="term-duration-badge">
                                {formatDuration(block.durationMs)}
                              </span>
                            )}
                            <span
                              className={`term-exit-pill ${
                                isSuccess ? 'ok' : isInterrupted ? 'warn' : 'err'
                              }`}
                            >
                              {isInterrupted
                                ? block.signal
                                : block.exitCode !== null
                                ? `exit ${block.exitCode}`
                                : 'done'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {outputSearchResult.filtering ? (
                    matchedLines &&
                    matchedLines.length > 0 && (
                      <pre className="term-block-output mono">
                        {matchedLines.map((line, idx) => (
                          <div key={idx} className="term-search-line">
                            {renderHighlightedText(line, searchQuery)}
                          </div>
                        ))}
                      </pre>
                    )
                  ) : (
                    block.chunks.length > 0 && (
                      <pre className="term-block-output mono">
                        {block.chunks.map((chunk, idx) => (
                          <AnsiOutputText
                            key={idx}
                            text={chunk.text}
                            stream={chunk.stream}
                          />
                        ))}
                      </pre>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Tab Autocomplete Candidates Bar */}
        {completionMatches.length > 0 && (
          <div className="term-completion-bar" role="listbox" aria-label="路径补全候选">
            <div className="term-completion-list">
              {completionMatches.map((item) => (
                <button
                  key={`${item.isDirectory ? 'd' : 'f'}:${item.name}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={`term-completion-item mono ${item.isDirectory ? 'dir' : 'file'}`}
                  title={item.isDirectory ? `${item.name}/` : item.name}
                  onClick={() => handlePickCompletion(item)}
                >
                  {item.isDirectory ? <Folder size={12} /> : <FileText size={12} />}
                  <span>{item.isDirectory ? `${item.name}${isWin ? '\\' : '/'}` : item.name}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="term-completion-close"
              title="关闭候选 (Esc)"
              aria-label="关闭候选"
              onClick={() => {
                setCompletionMatches([]);
                inputRef.current?.focus();
              }}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Bottom Interactive Prompt Bar */}
        <div className="term-input-bar">
          <span
            className={`term-input-prefix mono ${activeTab?.running ? 'stdin' : ''}`}
          >
            {activeTab?.running ? 'STDIN >' : '$'}
          </span>

          <input
            ref={inputRef}
            type="text"
            className="term-input mono"
            style={{ fontSize: `${fontSize}px` }}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              if (completionMatches.length > 0) {
                setCompletionMatches([]);
              }
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={
              activeTab?.running
                ? '输入内容发送至标准输入，Ctrl+C 停止...'
                : '输入命令（Tab 补全，↑/↓ 历史，Ctrl+L 清屏）'
            }
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
          />

          {activeTab?.running ? (
            <button
              type="button"
              className="term-run-btn stdin"
              onClick={() => {
                const payload = inputValue;
                setInputValue('');
                void handleSendStdin(payload);
              }}
            >
              <CornerDownLeft size={13} />
              <span>发送</span>
            </button>
          ) : (
            <button
              type="button"
              className="term-run-btn"
              disabled={!inputValue.trim()}
              onClick={() => {
                const cmd = inputValue;
                setInputValue('');
                void executeCommand(cmd);
              }}
            >
              <Play size={12} />
              <span>运行</span>
            </button>
          )}
        </div>
      </section>

      {/* Right Quick Commands Panel */}
      {showPresets && (
        <aside className="term-presets" aria-label="常用命令">
          <div className="term-presets-head">
            <span className="term-presets-title">常用命令</span>
            <button
              type="button"
              className={`term-add-toggle ${showAddForm ? 'active' : ''}`}
              onClick={() => setShowAddForm((v) => !v)}
            >
              {showAddForm ? <X size={13} /> : <Plus size={13} />}
              <span>{showAddForm ? '取消' : '添加'}</span>
            </button>
          </div>

          {showAddForm && (
            <form className="term-add-form" onSubmit={(e) => void handleAddCustomCommand(e)}>
              <input
                type="text"
                className="term-add-input"
                placeholder="名称（如：重启本地服务）"
                value={newCmdName}
                onChange={(e) => setNewCmdName(e.target.value)}
                autoFocus
              />
              <input
                type="text"
                className="term-add-input mono"
                placeholder="命令（如：npm run dev）"
                value={newCmdText}
                onChange={(e) => setNewCmdText(e.target.value)}
              />
              <button type="submit" className="btn btn-primary term-add-save">
                保存
              </button>
            </form>
          )}

          <div className="term-presets-search">
            <Search size={13} className="term-search-icon" />
            <input
              type="text"
              className="term-search-input"
              placeholder="搜索命令..."
              value={presetSearch}
              onChange={(e) => setPresetSearch(e.target.value)}
            />
            {presetSearch && (
              <button
                type="button"
                className="term-search-clear"
                aria-label="清空搜索"
                onClick={() => setPresetSearch('')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="term-cat-pills">
            {CATEGORY_TABS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`term-cat-pill ${presetCategory === cat.id ? 'active' : ''}`}
                onClick={() => setPresetCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="term-preset-list">
            {filteredPresets.length === 0 ? (
              <div className="term-preset-empty">
                {presetCategory === 'custom' && !presetSearch ? '暂无自定义命令' : '无匹配命令'}
              </div>
            ) : (
              filteredPresets.map((cmd) => (
                <div key={cmd.id} className="term-preset-item">
                  <div className="term-preset-info">
                    <div className="term-preset-name" title={cmd.name}>
                      {cmd.name}
                    </div>
                    <div className="term-preset-cmd mono" title={cmd.command}>
                      {cmd.command}
                    </div>
                  </div>

                  <div className="term-preset-actions">
                    <button
                      type="button"
                      className="term-preset-btn run"
                      title="直接运行"
                      aria-label={`运行 ${cmd.name}`}
                      onClick={() => handleRunPreset(cmd.command)}
                    >
                      <Play size={12} />
                    </button>
                    <button
                      type="button"
                      className="term-preset-btn"
                      title="填入输入框"
                      aria-label={`填入 ${cmd.name}`}
                      onClick={() => handleFillPreset(cmd.command)}
                    >
                      <CornerDownLeft size={12} />
                    </button>
                    {!cmd.builtin && (
                      <button
                        type="button"
                        className="term-preset-btn del"
                        title="删除自定义命令"
                        aria-label={`删除 ${cmd.name}`}
                        onClick={() => void handleDeleteCustomCommand(cmd.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
