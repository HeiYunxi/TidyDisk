import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Calendar,
  CheckCircle2,
  Eye,
  FolderKanban,
  FolderSearch,
  History,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
} from 'lucide-react';
import type {
  AIProviderConfig,
  OrganizeHistoryBatch,
  OrganizePlan,
  OrganizeStrategy,
  QuickDirectory,
} from '../types/electron';
import { formatBytes, formatDateTime } from '../utils/format';

interface OrganizerViewProps {
  quickDirs: QuickDirectory[];
  aiConfig: AIProviderConfig;
  onOpenSettings: () => void;
}

const STRATEGIES: Array<{
  id: OrganizeStrategy;
  title: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'by-type',
    title: '按文件类型分类',
    desc: '自动归类为图片、视频、文档、压缩包、安装包、代码等目录',
    icon: <FolderKanban size={18} color="var(--accent)" />,
  },
  {
    id: 'by-date',
    title: '按修改时间归档',
    desc: '按年份或年月文件夹归档，适合素材库与历史文件整理',
    icon: <Calendar size={18} color="#10b981" />,
  },
  {
    id: 'by-type-date',
    title: '类型 + 时间组合',
    desc: '例如「图片/2026-12」「文档/2026-12」，层级清晰',
    icon: <Layers size={18} color="#f59e0b" />,
  },
  {
    id: 'ai-smart',
    title: 'AI 语义智能整理',
    desc: '调用已配置的 OpenAI 兼容模型（仅传文件名元数据）智能分类',
    icon: <Bot size={18} color="#8b5cf6" />,
  },
];

export const OrganizerView: React.FC<OrganizerViewProps> = ({
  quickDirs,
  aiConfig,
  onOpenSettings,
}) => {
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
  const [banner, setBanner] = useState<{ type: 'success' | 'warning' | 'info'; text: string } | null>(
    null
  );

  const loadHistory = async () => {
    const batches = await window.tidyApi.getOrganizeHistory();
    setHistory(batches);
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    if (!targetDir && defaultDownloads) {
      setTargetDir(defaultDownloads);
    }
  }, [defaultDownloads, targetDir]);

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

  const handlePreview = async () => {
    if (!targetDir) return;
    setPlanning(true);
    setBanner(null);
    try {
      const nextPlan = await window.tidyApi.createOrganizePlan({
        targetDir,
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
      await loadHistory();
    } catch (err) {
      setBanner({
        type: 'warning',
        text: `撤销失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setUndoingId(null);
    }
  };

  return (
    <div className="stack-md">
      {/* Step 1: Pick Target & Strategy */}
      <div className="card stack-md">
        <div className="row" style={{ gap: 10 }}>
          <input
            className="input mono"
            value={targetDir}
            onChange={(e) => {
              setTargetDir(e.target.value);
              setPlan(null);
            }}
            placeholder="选择要整理的目录（推荐：下载 Downloads 或 桌面 Desktop）"
          />
          <button className="btn" onClick={handleBrowse}>
            <FolderSearch size={15} />
            选择目录
          </button>
          <button
            className="btn btn-primary"
            disabled={!targetDir || planning}
            onClick={handlePreview}
          >
            {planning ? <RefreshCw size={15} className="spin" /> : <Eye size={15} />}
            {planning ? '正在生成方案...' : '预览整理方案 (Dry-run)'}
          </button>
        </div>

        <div className="row-wrap">
          <span className="muted" style={{ fontSize: 12 }}>
            常用目录：
          </span>
          {quickDirs
            .filter((d) => d.exists && ['downloads', 'desktop', 'documents'].includes(d.id))
            .map((dir) => (
              <button
                key={dir.id}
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

        {/* Strategy Selector */}
        <div className="grid-4">
          {STRATEGIES.map((s) => {
            const active = strategy === s.id;
            return (
              <button
                key={s.id}
                onClick={() => {
                  setStrategy(s.id);
                  setPlan(null);
                }}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                  background: active ? 'var(--bg-active)' : 'var(--bg-app)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div className="row" style={{ marginBottom: 6 }}>
                  {s.icon}
                  <strong style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
                    {s.title}
                  </strong>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>
                  {s.desc}
                </div>
              </button>
            );
          })}
        </div>

        {/* Strategy Extra Options */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="row-wrap" style={{ gap: 16 }}>
            {(strategy === 'by-date' || strategy === 'by-type-date') && (
              <div className="row" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  时间粒度：
                </span>
                <select
                  className="select"
                  style={{ width: 130, padding: '5px 8px' }}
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
            <button className="btn btn-sm" onClick={onOpenSettings}>
              <Settings size={13} />
              {aiConfig.enabled ? `AI 已启用 (${aiConfig.model})` : '前往配置 AI 模型接口'}
            </button>
          )}
        </div>

        <details>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 12.5 }}>
            高级：自定义扩展名映射规则（可选，每行一条如 <span className="mono">.pdf = 电子书与合同</span>）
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
          <div className="row">
            <CheckCircle2 size={16} />
            <span>{banner.text}</span>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={() => setBanner(null)}>
            关闭
          </button>
        </div>
      )}

      {/* Step 2: Dry-Run Preview Table */}
      {plan && plan.moves.length > 0 && (
        <div className="card stack-sm" style={{ padding: 0, overflow: 'hidden' }}>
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
              <div className="row">
                <Sparkles size={16} color="var(--accent)" />
                <strong>
                  整理方案预览（共 {plan.moves.length} 项待移动，已勾选 {selectedMoveIds.size} 项）
                </strong>
                {plan.usedAI && <span className="badge badge-info">AI 智能生成</span>}
              </div>
              <div className="row-wrap" style={{ marginTop: 6 }}>
                {Object.entries(plan.categorySummary).map(([folder, count]) => (
                  <span key={folder} className="badge badge-neutral">
                    {folder} ({count})
                  </span>
                ))}
              </div>
            </div>

            <div className="row">
              <button className="btn btn-sm" onClick={() => setPlan(null)} disabled={applying}>
                取消预览
              </button>
              <button
                className="btn btn-primary"
                disabled={selectedMoveIds.size === 0 || applying}
                onClick={handleApply}
              >
                <Play size={14} />
                {applying ? '正在整理...' : `确认执行整理 (${selectedMoveIds.size} 项)`}
              </button>
            </div>
          </div>

          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="list-table">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>
                    <input
                      type="checkbox"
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
                  <th>原文件</th>
                  <th style={{ width: 24 }} />
                  <th>目标位置</th>
                  <th>归类依据</th>
                  <th style={{ width: 90, textAlign: 'right' }}>大小</th>
                </tr>
              </thead>
              <tbody>
                {plan.moves.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedMoveIds.has(item.id)}
                        onChange={() => {
                          const next = new Set(selectedMoveIds);
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
                          setSelectedMoveIds(next);
                        }}
                      />
                    </td>
                    <td style={{ maxWidth: 220 }}>
                      <div className="truncate" style={{ fontWeight: 500 }}>
                        {item.fileName}
                      </div>
                    </td>
                    <td>
                      <ArrowRight size={14} className="muted" />
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      <div className="truncate">
                        <span className="badge badge-info" style={{ marginRight: 6 }}>
                          {item.categoryFolder}
                        </span>
                        <span>{item.newFileName}</span>
                      </div>
                      {item.conflictResolved && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          已自动避让同名冲突
                        </div>
                      )}
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {item.reason}
                    </td>
                    <td style={{ textAlign: 'right', fontSize: 12.5 }}>
                      {formatBytes(item.size)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step 3: History & One-Click Undo */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <History size={17} color="var(--accent)" />
            整理历史与一键撤销
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            所有整理操作均有完整本地回滚记录
          </span>
        </div>

        {history.length === 0 ? (
          <div className="muted" style={{ fontSize: 13, padding: '10px 0' }}>
            暂无整理记录。执行一次文件整理后，这里会显示可一键撤销的批次日志。
          </div>
        ) : (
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
                  <td style={{ width: 150, fontSize: 12.5 }}>
                    {formatDateTime(batch.timestamp)}
                  </td>
                  <td className="mono truncate" style={{ maxWidth: 320 }}>
                    {batch.targetDir}
                  </td>
                  <td>{batch.moves.length} 个文件</td>
                  <td>
                    {batch.undone ? (
                      <span className="badge badge-neutral">已撤销</span>
                    ) : (
                      <span className="badge badge-safe">可撤销</span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="btn btn-sm"
                      disabled={batch.undone || undoingId === batch.batchId}
                      onClick={() => handleUndo(batch.batchId)}
                    >
                      <RotateCcw size={13} />
                      {undoingId === batch.batchId ? '撤销中...' : '一键撤销'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
