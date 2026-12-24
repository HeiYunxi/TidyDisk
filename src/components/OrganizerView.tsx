import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Folder,
  FolderKanban,
  FolderSearch,
  History,
  Layers,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import type {
  AIProviderConfig,
  OrganizeHistoryBatch,
  OrganizePlan,
  OrganizeStrategy,
  QuickDirectory,
  WatchOrganizeConfig,
  WatchStatus,
} from '../types/electron';
import { formatBytes, formatDateTime } from '../utils/format';
import { useFolderDrop } from '../hooks/useFolderDrop';
import { FolderDropOverlay } from './FolderDropOverlay';
import { useToast } from './ToastProvider';

interface OrganizerViewProps {
  quickDirs: QuickDirectory[];
  aiConfig: AIProviderConfig;
  watchConfig: WatchOrganizeConfig;
  onOpenSettings: () => void;
}

const WATCH_DEBOUNCE_OPTIONS = [
  { value: 3, label: '3 秒（极速响应）' },
  { value: 5, label: '5 秒（推荐）' },
  { value: 15, label: '15 秒（适合大文件下载）' },
  { value: 30, label: '30 秒（宽松等待）' },
];

const STRATEGIES: Array<{
  id: OrganizeStrategy;
  title: string;
  desc: string;
  iconBg: string;
  iconColor: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'by-type',
    title: '按文件类型分类',
    desc: '自动归类为图片、视频、文档、压缩包、安装包、代码等目录',
    iconBg: 'var(--accent-soft)',
    iconColor: 'var(--accent)',
    icon: <FolderKanban size={17} aria-hidden="true" />,
  },
  {
    id: 'by-date',
    title: '按修改时间归档',
    desc: '按年份或年月文件夹归档，适合素材库与历史文件整理',
    iconBg: 'var(--success-soft)',
    iconColor: 'var(--success)',
    icon: <Calendar size={17} aria-hidden="true" />,
  },
  {
    id: 'by-type-date',
    title: '类型 + 时间组合',
    desc: '例如「图片/2026-12」「文档/2026-12」，层级清晰',
    iconBg: 'var(--warning-soft)',
    iconColor: 'var(--warning)',
    icon: <Layers size={17} aria-hidden="true" />,
  },
  {
    id: 'ai-smart',
    title: 'AI 语义智能整理',
    desc: '调用已配置的 OpenAI 兼容模型（仅传文件名元数据）智能分类',
    iconBg: 'var(--accent-soft)',
    iconColor: 'var(--accent)',
    icon: <Bot size={17} aria-hidden="true" />,
  },
];

const STEP_BADGE_STYLE = (active: boolean): React.CSSProperties => ({
  width: 22,
  height: 22,
  borderRadius: '50%',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 11.5,
  fontWeight: 700,
  flexShrink: 0,
  background: active ? 'var(--accent)' : 'var(--bg-subtle)',
  color: active ? '#ffffff' : 'var(--text-muted)',
  border: active ? '1px solid var(--accent)' : '1px solid var(--border-strong)',
});

export const OrganizerView: React.FC<OrganizerViewProps> = ({
  quickDirs,
  aiConfig,
  watchConfig,
  onOpenSettings,
}) => {
  const toast = useToast();
  const defaultDownloads = quickDirs.find((d) => d.id === 'downloads' && d.exists)?.path || '';
  const [targetDir, setTargetDir] = useState(defaultDownloads);
  const [strategy, setStrategy] = useState<OrganizeStrategy>('by-type');
  const [dateFormat, setDateFormat] = useState<'YYYY' | 'YYYY-MM'>('YYYY-MM');
  const [ignoreHidden, setIgnoreHidden] = useState(true);
  const [skipActiveDownloads, setSkipActiveDownloads] = useState(true);
  const [customMappingText, setCustomMappingText] = useState('');

  const [planning, setPlanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [plan, setPlan] = useState<OrganizePlan | null>(null);
  const [selectedMoveIds, setSelectedMoveIds] = useState<Set<string>>(new Set());

  const [history, setHistory] = useState<OrganizeHistoryBatch[]>([]);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: 'success' | 'warning' | 'info';
    text: string;
  } | null>(null);

  // Real-time folder watcher state
  const [watchDraft, setWatchDraft] = useState<WatchOrganizeConfig>(() => ({
    ...watchConfig,
    targetDir: watchConfig.targetDir || defaultDownloads,
  }));
  const [watchStatus, setWatchStatus] = useState<WatchStatus>({
    running: false,
    targetDir: watchConfig.targetDir || '',
    totalAutoMoved: 0,
    lastRunAt: null,
    lastError: null,
  });
  const [watchSaving, setWatchSaving] = useState(false);
  const lastWatchMovedRef = useRef(0);
  const lastWatchRunRef = useRef<number | null>(null);

  const loadHistory = useCallback(async () => {
    const batches = await window.tidyApi.getOrganizeHistory();
    setHistory(batches);
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    let mounted = true;
    void window.tidyApi.getWatcherStatus().then((status) => {
      if (!mounted) return;
      setWatchStatus(status);
      lastWatchMovedRef.current = status.totalAutoMoved;
      lastWatchRunRef.current = status.lastRunAt;
    });

    const unsub = window.tidyApi.onWatcherStatus((status) => {
      setWatchStatus(status);
      const hasNewAutoMove =
        status.totalAutoMoved > lastWatchMovedRef.current ||
        (status.lastRunAt !== null && status.lastRunAt !== lastWatchRunRef.current);
      if (hasNewAutoMove) {
        lastWatchMovedRef.current = status.totalAutoMoved;
        lastWatchRunRef.current = status.lastRunAt;
        void loadHistory();
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [loadHistory]);

  useEffect(() => {
    setWatchDraft((prev) => ({
      ...watchConfig,
      targetDir: watchConfig.targetDir || prev.targetDir || defaultDownloads,
    }));
  }, [watchConfig, defaultDownloads]);

  useEffect(() => {
    if (!watchDraft.targetDir && (targetDir || defaultDownloads)) {
      setWatchDraft((prev) =>
        prev.targetDir ? prev : { ...prev, targetDir: targetDir || defaultDownloads }
      );
    }
  }, [watchDraft.targetDir, targetDir, defaultDownloads]);

  useEffect(() => {
    if (!targetDir && defaultDownloads) {
      setTargetDir(defaultDownloads);
    }
  }, [defaultDownloads, targetDir]);

  const applyWatchConfig = async (nextConfig: WatchOrganizeConfig) => {
    setWatchSaving(true);
    try {
      const nextStatus = await window.tidyApi.updateWatcherConfig(nextConfig);
      setWatchStatus(nextStatus);
      setWatchDraft((prev) => ({
        ...nextConfig,
        enabled: nextStatus.running,
        targetDir: nextConfig.targetDir || prev.targetDir,
      }));
      if (nextStatus.lastError) {
        setBanner({ type: 'warning', text: nextStatus.lastError });
      }
    } finally {
      setWatchSaving(false);
    }
  };

  const handleWatchToggle = () => {
    const effectiveDir = (watchDraft.targetDir || targetDir || defaultDownloads).trim();
    if (!watchStatus.running && !effectiveDir) {
      setBanner({ type: 'warning', text: '请先选择需要实时监听整理的文件夹。' });
      return;
    }
    void applyWatchConfig({
      ...watchDraft,
      targetDir: effectiveDir,
      enabled: !watchStatus.running,
    });
  };

  const handleWatchBrowse = async () => {
    const picked = await window.tidyApi.selectFolder(
      watchDraft.targetDir || targetDir || undefined
    );
    if (!picked) return;
    const next = { ...watchDraft, targetDir: picked };
    setWatchDraft(next);
    if (watchStatus.running) {
      void applyWatchConfig({ ...next, enabled: true });
    }
  };

  const handleWatchFieldChange = (patch: Partial<WatchOrganizeConfig>) => {
    const next = { ...watchDraft, ...patch };
    setWatchDraft(next);
    if (watchStatus.running) {
      void applyWatchConfig({ ...next, enabled: true });
    }
  };

  const parseCustomMappings = (): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const rawLine of customMappingText.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.includes('=')) continue;
      const [extPart, folderPart] = line.split('=').map((s) => s.trim());
      if (extPart && folderPart) {
        map[extPart] = folderPart;
      }
    }
    return map;
  };

  const handleBrowse = async () => {
    const picked = await window.tidyApi.selectFolder(targetDir || undefined);
    if (picked) {
      setTargetDir(picked);
      setPlan(null);
    }
  };

  const handlePreview = async (overrideDir?: string) => {
    const dir = overrideDir ?? targetDir;
    if (!dir) return;
    setPlanning(true);
    setBanner(null);
    try {
      const nextPlan = await window.tidyApi.createOrganizePlan({
        targetDir: dir,
        strategy,
        dateFormat,
        ignoreHidden,
        skipActiveDownloads,
        includeSubfolders: false,
        customMappings: parseCustomMappings(),
        aiConfig,
      });
      setPlan(nextPlan);
      setSelectedMoveIds(new Set(nextPlan.moves.map((m) => m.id)));
      if (nextPlan.aiNote) {
        setBanner({ type: 'warning', text: nextPlan.aiNote });
      } else if (nextPlan.moves.length === 0) {
        setBanner({
          type: 'info',
          text: '该目录下目前没有需要移动整理的散落文件（子目录保持不动）。',
        });
      }
    } catch (err) {
      setBanner({
        type: 'warning',
        text: `生成预览失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setPlanning(false);
    }
  };

  const { isDragging, dropProps } = useFolderDrop({
    disabled: planning || applying,
    onDropFolder: (dir) => {
      setTargetDir(dir);
      setPlan(null);
      toast.info(`已载入整理目录，正在生成预览：${dir}`);
      void handlePreview(dir);
    },
  });

  const handleApply = async () => {
    if (!plan || selectedMoveIds.size === 0) return;
    setApplying(true);
    setBanner(null);
    try {
      const res = await window.tidyApi.applyOrganizePlan(
        plan,
        Array.from(selectedMoveIds)
      );
      setBanner({
        type: res.failed.length > 0 ? 'warning' : 'success',
        text: `整理完成！成功归类 ${res.movedCount} 个文件${
          res.failed.length > 0 ? `（${res.failed.length} 项失败）` : ''
        }。若不满意可随时在下方点击“一键撤销”。`,
      });
      if (res.failed.length > 0) {
        toast.warning(`已整理 ${res.movedCount} 个文件，${res.failed.length} 项失败`);
      } else {
        toast.success(`整理完成：成功归类 ${res.movedCount} 个文件`);
      }
      setPlan(null);
      await loadHistory();
    } finally {
      setApplying(false);
    }
  };

  const handleUndo = async (batchId: string) => {
    setUndoingId(batchId);
    setBanner(null);
    try {
      const res = await window.tidyApi.undoOrganizeBatch(batchId);
      setBanner({
        type: res.failed.length > 0 ? 'warning' : 'success',
        text: `已成功撤销！还原了 ${res.restoredCount} 个文件，并自动清理了 ${res.removedEmptyDirs} 个新建空分类目录。`,
      });
      toast.success(`已撤销整理：还原 ${res.restoredCount} 个文件`);
      await loadHistory();
    } catch (err) {
      const msg = `撤销失败：${err instanceof Error ? err.message : String(err)}`;
      setBanner({
        type: 'warning',
        text: msg,
      });
      toast.error(msg);
    } finally {
      setUndoingId(null);
    }
  };

  const hasPreview = Boolean(plan && plan.moves.length > 0);

  return (
    <div className="stack-md drop-zone-container" {...dropProps}>
      <FolderDropOverlay
        visible={isDragging}
        title="松开鼠标以载入目录 / 文件所在路径"
        subtitle="拖入任意文件夹或文件，立即生成整理预览方案"
      />

      {/* Step-Flow Header Strip */}
      <div
        className="card row-between"
        style={{ padding: '12px 18px', flexWrap: 'wrap', gap: 12 }}
      >
        <div className="row-wrap" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 7, fontSize: 12.5 }}>
            <span style={STEP_BADGE_STYLE(Boolean(targetDir))}>1</span>
            <span style={{ fontWeight: targetDir ? 600 : 500 }}>选择整理目录</span>
          </div>
          <ArrowRight size={13} className="muted" aria-hidden="true" />
          <div className="row" style={{ gap: 7, fontSize: 12.5 }}>
            <span style={STEP_BADGE_STYLE(Boolean(targetDir))}>2</span>
            <span style={{ fontWeight: 600 }}>整理策略 & AI</span>
          </div>
          <ArrowRight size={13} className="muted" aria-hidden="true" />
          <div className="row" style={{ gap: 7, fontSize: 12.5 }}>
            <span style={STEP_BADGE_STYLE(hasPreview)}>3</span>
            <span style={{ fontWeight: hasPreview ? 650 : 500, color: hasPreview ? 'var(--accent)' : undefined }}>
              预览变更计划
            </span>
          </div>
          <ArrowRight size={13} className="muted" aria-hidden="true" />
          <div className="row" style={{ gap: 7, fontSize: 12.5 }}>
            <span style={STEP_BADGE_STYLE(history.length > 0)}>4</span>
            <span style={{ fontWeight: 500 }}>执行与一键撤销</span>
          </div>
        </div>
        <span className="row muted" style={{ fontSize: 11.5, gap: 5 }}>
          <UploadCloud size={13} aria-hidden="true" />
          支持拖入文件夹直接预览
        </span>
      </div>

      {/* Step 1 & 2: Target Directory & Strategy Configuration */}
      <div className="card stack-md" style={{ padding: '18px 20px' }}>
        <div className="stack-sm">
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: '1 1 280px' }}>
              <Folder
                size={15}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                className="input mono"
                style={{ paddingLeft: 34, height: 38 }}
                value={targetDir}
                onChange={(e) => {
                  setTargetDir(e.target.value);
                  setPlan(null);
                }}
                placeholder="选择要整理的目录（推荐：下载 Downloads 或 桌面 Desktop）"
              />
            </div>
            <button
              type="button"
              className="btn"
              style={{ height: 38 }}
              onClick={handleBrowse}
            >
              <FolderSearch size={15} aria-hidden="true" />
              选择目录
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 38 }}
              disabled={!targetDir || planning}
              onClick={() => void handlePreview()}
            >
              {planning ? (
                <RefreshCw size={15} className="spin" aria-hidden="true" />
              ) : (
                <Eye size={15} aria-hidden="true" />
              )}
              {planning ? '正在生成方案...' : '预览整理方案 (Dry-run)'}
            </button>
          </div>

          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              常用目录：
            </span>
            {quickDirs
              .filter((d) => d.exists && ['downloads', 'desktop', 'documents'].includes(d.id))
              .map((dir) => (
                <button
                  key={dir.id}
                  type="button"
                  className={`btn btn-sm ${targetDir === dir.path ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setTargetDir(dir.path);
                    setPlan(null);
                  }}
                >
                  {dir.label}
                </button>
              ))}
          </div>
        </div>

        {/* Strategy Selector Cards */}
        <div className="grid-4">
          {STRATEGIES.map((s) => {
            const active = strategy === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setStrategy(s.id);
                  setPlan(null);
                }}
                style={{
                  textAlign: 'left',
                  padding: '13px 14px',
                  borderRadius: 12,
                  border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                  background: active ? 'var(--bg-active)' : 'var(--bg-app)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div className="row-between">
                  <div
                    aria-hidden="true"
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 9,
                      background: s.iconBg,
                      color: s.iconColor,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {s.icon}
                  </div>
                  {active && (
                    <span
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        color: '#ffffff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      aria-hidden="true"
                    >
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text-primary)' }}>
                    {s.title}
                  </div>
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.45, marginTop: 3 }}>
                    {s.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Strategy Extra Options */}
        <div
          className="row-between"
          style={{
            flexWrap: 'wrap',
            gap: 12,
            paddingTop: 10,
            borderTop: '1px solid var(--border)',
          }}
        >
          <div className="row-wrap" style={{ gap: 16 }}>
            {(strategy === 'by-date' || strategy === 'by-type-date') && (
              <div className="row" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  时间粒度：
                </span>
                <select
                  className="select"
                  style={{ width: 134, padding: '5px 8px' }}
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value as 'YYYY' | 'YYYY-MM')}
                >
                  <option value="YYYY-MM">按年月 (2026-12)</option>
                  <option value="YYYY">按年份 (2026)</option>
                </select>
              </div>
            )}

            <label className="row" style={{ fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ignoreHidden}
                onChange={(e) => setIgnoreHidden(e.target.checked)}
              />
              <span>忽略隐藏文件 (.DS_Store 等)</span>
            </label>

            <label className="row" style={{ fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={skipActiveDownloads}
                onChange={(e) => setSkipActiveDownloads(e.target.checked)}
              />
              <span>跳过下载中临时文件 (.crdownload / .part)</span>
            </label>
          </div>

          {strategy === 'ai-smart' && (
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              <Settings size={13} aria-hidden="true" />
              {aiConfig.enabled ? `AI 已启用 (${aiConfig.model})` : '前往配置 AI 模型接口'}
            </button>
          )}
        </div>

        <details>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 12.5 }}>
            高级：自定义扩展名映射规则（可选，每行一条如{' '}
            <span className="mono">.pdf = 电子书与合同</span>）
          </summary>
          <textarea
            className="textarea mono"
            style={{ marginTop: 8 }}
            value={customMappingText}
            onChange={(e) => setCustomMappingText(e.target.value)}
            placeholder={`.pdf = 重要PDF\n.dmg = Mac安装包\n.fig = 设计源文件`}
          />
        </details>
      </div>

      {banner && (
        <div
          className={`banner ${
            banner.type === 'success'
              ? 'banner-success'
              : banner.type === 'warning'
              ? 'banner-warning'
              : 'banner-info'
          }`}
        >
          <div className="row" style={{ gap: 8 }}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setBanner(null)}
          >
            关闭
          </button>
        </div>
      )}

      {/* Step 3: Dry-Run Preview Table */}
      {plan && plan.moves.length > 0 && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div
            className="row-between"
            style={{
              padding: '14px 18px',
              borderBottom: '1px solid var(--border)',
              background: 'var(--bg-subtle)',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div>
              <div
                className="row"
                style={{ gap: 8, fontVariantNumeric: 'tabular-nums' }}
              >
                <Sparkles size={16} color="var(--accent)" aria-hidden="true" />
                <strong>
                  整理方案预览（共 {plan.moves.length} 项待移动 · 已勾选 {selectedMoveIds.size} 项）
                </strong>
                {plan.usedAI && <span className="badge badge-info">AI 智能生成</span>}
              </div>
              <div className="row-wrap" style={{ marginTop: 8, gap: 6 }}>
                {Object.entries(plan.categorySummary).map(([folder, count]) => (
                  <span
                    key={folder}
                    className="badge badge-neutral"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {folder} ({count})
                  </span>
                ))}
              </div>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPlan(null)}
                disabled={applying}
              >
                取消预览
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={selectedMoveIds.size === 0 || applying}
                onClick={handleApply}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                <Play size={14} aria-hidden="true" />
                {applying ? '正在整理...' : `确认执行整理 (${selectedMoveIds.size} 项)`}
              </button>
            </div>
          </div>

          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table className="list-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input
                      type="checkbox"
                      aria-label="全选待移动文件"
                      checked={selectedMoveIds.size === plan.moves.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedMoveIds(new Set(plan.moves.map((m) => m.id)));
                        } else {
                          setSelectedMoveIds(new Set());
                        }
                      }}
                    />
                  </th>
                  <th>原文件 → 目标分类路径</th>
                  <th>归类依据</th>
                  <th style={{ width: 96, textAlign: 'right' }}>大小</th>
                </tr>
              </thead>
              <tbody>
                {plan.moves.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择整理 ${item.fileName}`}
                        checked={selectedMoveIds.has(item.id)}
                        onChange={() => {
                          const next = new Set(selectedMoveIds);
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
                          setSelectedMoveIds(next);
                        }}
                      />
                    </td>
                    <td>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <span
                          className="truncate"
                          style={{
                            maxWidth: 210,
                            fontWeight: 550,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border)',
                            fontSize: 12.5,
                          }}
                          title={item.fileName}
                        >
                          {item.fileName}
                        </span>
                        <ArrowRight size={14} color="var(--accent)" aria-hidden="true" />
                        <span className="badge badge-info">{item.categoryFolder}</span>
                        <span
                          className="truncate"
                          style={{ maxWidth: 200, fontSize: 12.5, color: 'var(--text-secondary)' }}
                          title={item.newFileName}
                        >
                          {item.newFileName}
                        </span>
                        {item.conflictResolved && (
                          <span className="badge badge-moderate">已避让重名</span>
                        )}
                      </div>
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {item.reason}
                    </td>
                    <td
                      style={{
                        textAlign: 'right',
                        fontSize: 12.5,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatBytes(item.size)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live Auto-Organize Folder Watcher Card */}
      <div
        className="card stack-md"
        style={{
          padding: '18px 20px',
          borderColor: watchStatus.running ? 'var(--success)' : undefined,
        }}
      >
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="row-wrap" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: watchStatus.running ? 'var(--success-soft)' : 'var(--accent-soft)',
                color: watchStatus.running ? 'var(--success)' : 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Radio size={18} />
            </div>
            <div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <strong style={{ fontSize: 14.5 }}>自动监听整理守护</strong>
                {watchStatus.running ? (
                  <span className="badge badge-safe">
                    <span
                      aria-hidden="true"
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: 'var(--success)',
                        boxShadow: '0 0 0 3px var(--success-soft)',
                        display: 'inline-block',
                      }}
                    />
                    实时运行中
                  </span>
                ) : (
                  <span className="badge badge-neutral">未开启</span>
                )}
                <span
                  className="badge badge-info"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  已自动整理 {watchStatus.totalAutoMoved} 个文件
                </span>
              </div>
              {watchStatus.lastRunAt && (
                <div
                  className="muted"
                  style={{ fontSize: 11.5, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}
                >
                  上次自动归类：{formatDateTime(watchStatus.lastRunAt)}
                </div>
              )}
            </div>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {watchStatus.running ? '守护已开启' : '开启实时守护'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={watchStatus.running}
              aria-label="开启或停止目录自动监听整理守护"
              className={`switch ${watchStatus.running ? 'on' : ''}`}
              disabled={watchSaving}
              onClick={handleWatchToggle}
              title="开启或停止目录自动监听整理守护"
            />
          </div>
        </div>

        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input
            className="input mono"
            style={{ flex: '1 1 280px' }}
            value={watchDraft.targetDir}
            onChange={(e) => setWatchDraft({ ...watchDraft, targetDir: e.target.value })}
            onBlur={() => {
              if (
                watchStatus.running &&
                watchDraft.targetDir.trim() !== watchStatus.targetDir
              ) {
                void applyWatchConfig({ ...watchDraft, enabled: true });
              }
            }}
            placeholder="选择自动监听的目录（默认：下载 Downloads）"
          />
          <button
            type="button"
            className="btn"
            onClick={handleWatchBrowse}
            disabled={watchSaving}
          >
            <FolderSearch size={15} aria-hidden="true" />
            选择监听目录
          </button>
          {targetDir && targetDir !== watchDraft.targetDir && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={watchSaving}
              onClick={() => handleWatchFieldChange({ targetDir })}
            >
              同步上方目录
            </button>
          )}
        </div>

        <div className="row-wrap" style={{ gap: 14 }}>
          <div className="row" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12.5 }}>
              整理策略：
            </span>
            <select
              className="select"
              style={{ width: 165, padding: '6px 10px' }}
              value={watchDraft.strategy}
              disabled={watchSaving}
              onChange={(e) =>
                handleWatchFieldChange({
                  strategy: e.target.value as WatchOrganizeConfig['strategy'],
                })
              }
            >
              <option value="by-type">按文件类型分类</option>
              <option value="by-date">按修改时间归档</option>
              <option value="by-type-date">类型 + 时间组合</option>
            </select>
          </div>

          {(watchDraft.strategy === 'by-date' || watchDraft.strategy === 'by-type-date') && (
            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12.5 }}>
                时间粒度：
              </span>
              <select
                className="select"
                style={{ width: 135, padding: '6px 10px' }}
                value={watchDraft.dateFormat}
                disabled={watchSaving}
                onChange={(e) =>
                  handleWatchFieldChange({
                    dateFormat: e.target.value as WatchOrganizeConfig['dateFormat'],
                  })
                }
              >
                <option value="YYYY-MM">按年月 (2026-12)</option>
                <option value="YYYY">按年份 (2026)</option>
              </select>
            </div>
          )}

          <div className="row" style={{ gap: 6 }}>
            <Clock size={14} className="muted" aria-hidden="true" />
            <span className="muted" style={{ fontSize: 12.5 }}>
              防抖延迟：
            </span>
            <select
              className="select"
              style={{ width: 188, padding: '6px 10px' }}
              value={watchDraft.debounceSeconds}
              disabled={watchSaving}
              onChange={(e) =>
                handleWatchFieldChange({ debounceSeconds: Number(e.target.value) })
              }
            >
              {WATCH_DEBOUNCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {watchStatus.lastError && (
          <div className="banner banner-warning">
            <div className="row" style={{ gap: 8 }}>
              <AlertCircle size={15} aria-hidden="true" />
              <span>{watchStatus.lastError}</span>
            </div>
          </div>
        )}

        <div className="row muted" style={{ fontSize: 12, gap: 6 }}>
          <ShieldCheck size={14} color="var(--success)" aria-hidden="true" />
          <span>
            新文件落盘防抖完成后自动归类，跳过隐藏文件及下载中临时文件（.crdownload / .part），所有批次均可在下方一键撤销。
          </span>
        </div>
      </div>

      {/* Step 4: History & One-Click Undo */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--bg-subtle)',
          }}
        >
          <div className="card-title">
            <History size={16} color="var(--accent)" aria-hidden="true" />
            整理历史与一键撤销
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            所有整理操作均有完整本地回滚记录
          </span>
        </div>

        {history.length === 0 ? (
          <div className="muted" style={{ fontSize: 13, padding: '24px 18px', textAlign: 'center' }}>
            暂无整理记录。执行一次文件整理后，这里会显示可一键撤销的批次日志。
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="list-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>整理目录</th>
                  <th>移动文件数</th>
                  <th>状态</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 12).map((batch) => (
                  <tr key={batch.batchId}>
                    <td
                      style={{
                        width: 156,
                        fontSize: 12.5,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatDateTime(batch.timestamp)}
                    </td>
                    <td className="mono truncate" style={{ maxWidth: 320 }} title={batch.targetDir}>
                      {batch.targetDir}
                    </td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {batch.moves.length} 个文件
                    </td>
                    <td>
                      {batch.undone ? (
                        <span className="badge badge-neutral">已撤销</span>
                      ) : (
                        <span className="badge badge-safe">可撤销</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={batch.undone || undoingId === batch.batchId}
                        onClick={() => handleUndo(batch.batchId)}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        {undoingId === batch.batchId ? '撤销中...' : '一键撤销'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
