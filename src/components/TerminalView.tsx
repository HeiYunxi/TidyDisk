import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CornerDownLeft,
  Copy,
  Eraser,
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
  TerminalCommandCategory,
  TerminalCommandPreset,
  TerminalExitEvent,
  TerminalOutputEvent,
} from '../types/electron';
import { parseAnsiSegments } from '../utils/ansi';
import { useToast } from './ToastProvider';

interface TerminalViewProps {
  isActive: boolean;
  customCommands: TerminalCommandPreset[];
  onSaveCustomCommands: (next: TerminalCommandPreset[]) => Promise<void> | void;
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
  history: string[];
  historyIndex: number;
  draftInput: string;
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
}) => {
  const toast = useToast();

  const [tabs, setTabs] = useState<TerminalTabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [inputValue, setInputValue] = useState<string>('');
  const [builtinPresets, setBuiltinPresets] = useState<TerminalCommandPreset[]>([]);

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
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  tabsRef.current = tabs;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0] || null,
    [tabs, activeTabId]
  );

  // Sync activeTabId if tabs change
  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === activeTabId)) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId]);

  const createNewTab = useCallback(async (initialCwd?: string) => {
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
        history: [],
        historyIndex: -1,
        draftInput: '',
      };
      setTabs((prev) => [...prev, nextTab]);
      setActiveTabId(info.sessionId);
      setInputValue('');
      return info.sessionId;
    } catch (err) {
      toast.error(`新建终端失败：${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }, [toast]);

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
            history: [],
            historyIndex: -1,
            draftInput: '',
          },
        ]);
        setActiveTabId(info.sessionId);
      })
      .catch(() => {
        // Ignore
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

  // Auto-scroll terminal viewport to bottom when active tab output updates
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
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeTabId, activeBlocksCount, lastBlockChunkLen, activeTabRunning]);

  // Focus input when tab becomes visible or switched
  useEffect(() => {
    if (isActive && activeTabId) {
      inputRef.current?.focus();
    }
  }, [isActive, activeTabId]);

  const handleCloseTab = useCallback(
    async (tabId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      if (tabsRef.current.length <= 1) return;
      await window.tidyApi.terminalClose(tabId);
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

  const executeCommand = useCallback(
    async (rawCommand: string) => {
      const tab = tabsRef.current.find((t) => t.id === activeTabId) || tabsRef.current[0];
      if (!tab) return;

      const trimmed = rawCommand.trim();
      if (!trimmed) return;

      if (tab.running) {
        toast.warning('当前终端有命令正在运行，请先停止或新建标签页');
        return;
      }

      if (trimmed === 'clear' || trimmed === 'cls') {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== tab.id) return t;
            const nextHistory =
              t.history[t.history.length - 1] === trimmed
                ? t.history
                : [...t.history.slice(-99), trimmed];
            return { ...t, blocks: [], history: nextHistory, historyIndex: -1, draftInput: '' };
          })
        );
        return;
      }

      const blockId = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newBlock: CommandBlock = {
        id: blockId,
        command: trimmed,
        cwd: tab.cwd,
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
          const nextHistory =
            t.history[t.history.length - 1] === trimmed
              ? t.history
              : [...t.history.slice(-99), trimmed];
          const nextBlocks = [...t.blocks.slice(-(MAX_BLOCKS_PER_TAB - 1)), newBlock];
          return {
            ...t,
            running: true,
            blocks: nextBlocks,
            history: nextHistory,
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
    [activeTabId, toast]
  );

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

  const handleBrowseFolder = useCallback(async () => {
    if (!activeTab) return;
    if (activeTab.running) {
      toast.warning('命令执行中，无法切换目录');
      return;
    }
    const picked = await window.tidyApi.selectFolder(activeTab.cwd);
    if (!picked) return;
    try {
      const updated = await window.tidyApi.terminalSetCwd(activeTab.id, picked);
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, cwd: updated.cwd } : t))
      );
      inputRef.current?.focus();
    } catch (err) {
      toast.error(`切换目录失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [activeTab, toast]);

  const handleCopyOutput = useCallback(async () => {
    if (!activeTab || activeTab.blocks.length === 0) {
      toast.info('当前终端暂无输出');
      return;
    }
    const plain = activeTab.blocks
      .map((blk) => {
        const header = `$ ${blk.command}`;
        const body = blk.chunks
          .map((c) => parseAnsiSegments(c.text).map((s) => s.text).join(''))
          .join('');
        return body ? `${header}\n${body}` : header;
      })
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

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!activeTab) return;

    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      const selection = window.getSelection()?.toString();
      if (selection) return; // Allow normal text copy if text is selected
      e.preventDefault();
      if (activeTab.running) {
        void handleInterrupt();
      } else if (inputValue) {
        setInputValue('');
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
      if (activeTab.history.length === 0) return;
      e.preventDefault();
      const nextIdx =
        activeTab.historyIndex === -1
          ? activeTab.history.length - 1
          : Math.max(0, activeTab.historyIndex - 1);
      const nextDraft = activeTab.historyIndex === -1 ? inputValue : activeTab.draftInput;
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id ? { ...t, historyIndex: nextIdx, draftInput: nextDraft } : t
        )
      );
      setInputValue(activeTab.history[nextIdx] || '');
      return;
    }

    if (!activeTab.running && e.key === 'ArrowDown') {
      if (activeTab.historyIndex === -1) return;
      e.preventDefault();
      if (activeTab.historyIndex >= activeTab.history.length - 1) {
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
        setInputValue(activeTab.history[nextIdx] || '');
      }
    }
  };

  const handleViewportClick = () => {
    const selected = window.getSelection()?.toString();
    if (!selected) {
      inputRef.current?.focus();
    }
  };

  const allPresets = useMemo<TerminalCommandPreset[]>(
    () => [
      ...customCommands.map((c) => ({ ...c, category: c.category || ('custom' as const), builtin: false })),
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
    inputRef.current?.focus();
  };

  const handleRunPreset = (command: string) => {
    setInputValue('');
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
                  onClick={() => setActiveTabId(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveTabId(tab.id);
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
            <button
              type="button"
              className="term-tool-btn"
              title="切换工作目录"
              disabled={!activeTab || activeTab.running}
              onClick={() => void handleBrowseFolder()}
            >
              <FolderOpen size={13} />
              <span>浏览目录</span>
            </button>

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
              <span>复制</span>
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

        {/* Working Directory Bar */}
        <div className="term-cwd-bar">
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

        {/* Dark Carbon Terminal Viewport */}
        <div
          ref={viewportRef}
          className="term-viewport"
          onClick={handleViewportClick}
        >
          {(!activeTab || activeTab.blocks.length === 0) ? (
            <div className="term-empty mono">
              <TerminalIcon size={15} />
              <span>{displayCwd}</span>
              <span className="term-empty-sep">·</span>
              <span>{shellLabel}</span>
            </div>
          ) : (
            activeTab.blocks.map((block) => {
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
                        <span className="term-block-cmd-text">{block.command}</span>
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

                  {block.chunks.length > 0 && (
                    <pre className="term-block-output mono">
                      {block.chunks.map((chunk, idx) => (
                        <AnsiOutputText
                          key={idx}
                          text={chunk.text}
                          stream={chunk.stream}
                        />
                      ))}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>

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
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={
              activeTab?.running
                ? '输入内容发送至标准输入，Ctrl+C 停止...'
                : '输入命令，回车执行（↑/↓ 历史，Ctrl+L 清屏）'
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
