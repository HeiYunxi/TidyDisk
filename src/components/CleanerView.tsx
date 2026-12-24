import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Globe,
  HardDrive,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CleanerCategory,
  CleanerRule,
  CleanExecutionResult,
  CleanScanSummary,
  DeleteMode,
  DevJunkProjectItem,
  RiskLevel,
} from '../types/electron';
import {
  CLEANER_CATEGORY_LABELS,
  formatBytes,
  formatDurationMs,
  RISK_META,
} from '../utils/format';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { useToast } from './ToastProvider';

interface CleanerViewProps {
  deleteMode: DeleteMode;
  whitelistPaths: string[];
  customRules: CleanerRule[];
  onChangeDeleteMode: (mode: DeleteMode) => void;
  onUpdateCleanerConfig: (
    whitelistPaths: string[],
    customCleanerRules: CleanerRule[]
  ) => Promise<void>;
  onCleaned: () => void;
}

const VALID_CATEGORIES = new Set<CleanerCategory>([
  'system',
  'browser',
  'developer',
  'downloads',
  'logs',
]);
const VALID_RISKS = new Set<RiskLevel>(['safe', 'moderate', 'caution']);

function getCategoryVisual(category: CleanerCategory): {
  icon: React.ReactNode;
  bg: string;
  color: string;
} {
  switch (category) {
    case 'browser':
      return {
        icon: <Globe size={16} aria-hidden="true" />,
        bg: 'var(--accent-soft)',
        color: 'var(--accent)',
      };
    case 'developer':
      return {
        icon: <Code2 size={16} aria-hidden="true" />,
        bg: 'var(--warning-soft)',
        color: 'var(--warning)',
      };
    case 'logs':
      return {
        icon: <FileText size={16} aria-hidden="true" />,
        bg: 'var(--bg-subtle)',
        color: 'var(--text-secondary)',
      };
    case 'downloads':
      return {
        icon: <Download size={16} aria-hidden="true" />,
        bg: 'var(--success-soft)',
        color: 'var(--success)',
      };
    default:
      return {
        icon: <HardDrive size={16} aria-hidden="true" />,
        bg: 'var(--accent-soft)',
        color: 'var(--accent)',
      };
  }
}

export const CleanerView: React.FC<CleanerViewProps> = ({
  deleteMode,
  whitelistPaths,
  customRules,
  onChangeDeleteMode,
  onUpdateCleanerConfig,
  onCleaned,
}) => {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'rules' | 'dev' | 'config'>('rules');
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<CleanScanSummary | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CleanerCategory | 'all'>('all');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [expandedRules, setExpandedRules] = useState<Set<string>>(new Set());

  // Dev workspace junk scanner
  const [devRoot, setDevRoot] = useState('');
  const [devScanning, setDevScanning] = useState(false);
  const [devItems, setDevItems] = useState<DevJunkProjectItem[]>([]);
  const [selectedDevPaths, setSelectedDevPaths] = useState<Set<string>>(new Set());

  // Whitelist & custom rules manager
  const [whitelistInput, setWhitelistInput] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [rulePath, setRulePath] = useState('');
  const [ruleRisk, setRuleRisk] = useState<RiskLevel>('moderate');
  const [ruleCategory, setRuleCategory] = useState<CleanerCategory>('system');
  const [ruleDesc, setRuleDesc] = useState('');
  const [ruleCleanContentsOnly, setRuleCleanContentsOnly] = useState(true);
  const [configNotice, setConfigNotice] = useState<{
    kind: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);
  const [jsonPanelMode, setJsonPanelMode] = useState<'closed' | 'export' | 'import'>('closed');
  const [jsonImportText, setJsonImportText] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  // Delete confirmation & feedback
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [lastResult, setLastResult] = useState<CleanExecutionResult | null>(null);

  const handleScanRules = async () => {
    setScanning(true);
    setLastResult(null);
    try {
      const res = await window.tidyApi.scanCleanable();
      setScanResult(res);
      // Safely auto-select ONLY `safe` risk entries by default
      const defaults = new Set<string>();
      for (const rule of res.rules) {
        if (rule.risk === 'safe') {
          for (const entry of rule.entries) {
            defaults.add(entry.path);
          }
        }
      }
      setSelectedPaths(defaults);
    } finally {
      setScanning(false);
    }
  };

  const handlePickAndScanDev = async () => {
    const picked = await window.tidyApi.selectFolder(devRoot || undefined);
    if (!picked) return;
    setDevRoot(picked);
    setDevScanning(true);
    setLastResult(null);
    try {
      const items = await window.tidyApi.scanDevJunk(picked);
      setDevItems(items);
      setSelectedDevPaths(new Set());
    } finally {
      setDevScanning(false);
    }
  };

  const visibleRules = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.rules.filter(
      (r) => categoryFilter === 'all' || r.category === categoryFilter
    );
  }, [scanResult, categoryFilter]);

  const selectedStats = useMemo(() => {
    if (subTab === 'rules') {
      if (!scanResult) return { paths: [] as string[], bytes: 0 };
      const paths: string[] = [];
      let bytes = 0;
      for (const rule of scanResult.rules) {
        for (const e of rule.entries) {
          if (selectedPaths.has(e.path)) {
            paths.push(e.path);
            bytes += e.size;
          }
        }
      }
      return { paths, bytes };
    } else {
      const paths: string[] = [];
      let bytes = 0;
      for (const item of devItems) {
        if (selectedDevPaths.has(item.path)) {
          paths.push(item.path);
          bytes += item.size;
        }
      }
      return { paths, bytes };
    }
  }, [subTab, scanResult, selectedPaths, devItems, selectedDevPaths]);

  const devTotalBytes = useMemo(
    () => devItems.reduce((sum, item) => sum + item.size, 0),
    [devItems]
  );

  const toggleRuleSelection = (ruleId: string, checked: boolean) => {
    const rule = scanResult?.rules.find((r) => r.ruleId === ruleId);
    if (!rule) return;
    const next = new Set(selectedPaths);
    for (const e of rule.entries) {
      if (checked) next.add(e.path);
      else next.delete(e.path);
    }
    setSelectedPaths(next);
  };

  const toggleEntrySelection = (entryPath: string) => {
    const next = new Set(selectedPaths);
    if (next.has(entryPath)) next.delete(entryPath);
    else next.add(entryPath);
    setSelectedPaths(next);
  };

  const toggleExpand = (ruleId: string) => {
    const next = new Set(expandedRules);
    if (next.has(ruleId)) next.delete(ruleId);
    else next.add(ruleId);
    setExpandedRules(next);
  };

  const handleConfirmDelete = async () => {
    setCleaning(true);
    try {
      const res = await window.tidyApi.executeCleanup(selectedStats.paths, deleteMode);
      setLastResult(res);
      setConfirmOpen(false);
      if (res.deletedCount > 0) {
        toast.success(
          `清理完成：已处理 ${res.deletedCount} 项，释放 ${formatBytes(res.freedBytes)}`
        );
      } else if (res.failed.length > 0) {
        toast.warning(res.failed[0]?.error || '清理未能完成');
      }
      onCleaned();
      // Re-scan current view to reflect newly freed space
      if (subTab === 'rules') {
        await handleScanRules();
      } else if (devRoot) {
        const refreshed = await window.tidyApi.scanDevJunk(devRoot);
        setDevItems(refreshed);
        setSelectedDevPaths(new Set());
      }
    } finally {
      setCleaning(false);
    }
  };

  const showNotice = (kind: 'success' | 'danger' | 'info', text: string) => {
    setConfigNotice({ kind, text });
    if (kind === 'success') toast.success(text);
    else if (kind === 'danger') toast.error(text);
    else toast.info(text);
  };

  const saveConfig = async (
    nextWhitelist: string[],
    nextCustomRules: CleanerRule[],
    successMsg: string
  ) => {
    setSavingConfig(true);
    try {
      await onUpdateCleanerConfig(nextWhitelist, nextCustomRules);
      showNotice('success', successMsg);
    } catch (err) {
      showNotice('danger', err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleBrowseWhitelist = async () => {
    const picked = await window.tidyApi.selectFolder();
    if (!picked) return;
    const trimmed = picked.trim();
    if (!trimmed) return;
    if (whitelistPaths.includes(trimmed)) {
      showNotice('info', '该目录已在白名单中');
      return;
    }
    await saveConfig(
      [...whitelistPaths, trimmed],
      customRules,
      `已添加白名单保护目录：${trimmed}`
    );
  };

  const handleAddWhitelistInput = async () => {
    const trimmed = whitelistInput.trim();
    if (!trimmed) return;
    if (whitelistPaths.includes(trimmed)) {
      showNotice('info', '该目录已在白名单中');
      return;
    }
    setWhitelistInput('');
    await saveConfig(
      [...whitelistPaths, trimmed],
      customRules,
      `已添加白名单保护目录：${trimmed}`
    );
  };

  const handleRemoveWhitelist = async (target: string) => {
    const next = whitelistPaths.filter((p) => p !== target);
    await saveConfig(next, customRules, '已从白名单移除该目录');
  };

  const handleBrowseRulePath = async () => {
    const picked = await window.tidyApi.selectFolder(rulePath || undefined);
    if (picked) setRulePath(picked);
  };

  const handleAddCustomRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = ruleName.trim();
    const cleanPath = rulePath.trim();
    if (!cleanName || !cleanPath) {
      showNotice('danger', '请填写规则名称并选择目标目录路径');
      return;
    }
    const newRule: CleanerRule = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      description: ruleDesc.trim() || `自定义清理目录：${cleanPath}`,
      category: ruleCategory,
      risk: ruleRisk,
      platforms: ['darwin', 'win32', 'linux'],
      paths: [cleanPath],
      cleanContentsOnly: ruleCleanContentsOnly,
    };
    await saveConfig(
      whitelistPaths,
      [...customRules, newRule],
      `已新增自定义规则「${cleanName}」`
    );
    setRuleName('');
    setRulePath('');
    setRuleDesc('');
  };

  const handleRemoveCustomRule = async (ruleId: string) => {
    const next = customRules.filter((r) => r.id !== ruleId);
    await saveConfig(whitelistPaths, next, '已删除自定义清理规则');
  };

  const exportedJson = useMemo(
    () =>
      JSON.stringify(
        {
          whitelistPaths,
          customCleanerRules: customRules,
        },
        null,
        2
      ),
    [whitelistPaths, customRules]
  );

  const handleCopyExportJson = async () => {
    try {
      await navigator.clipboard.writeText(exportedJson);
      showNotice('success', '已复制规则与白名单 JSON 到剪贴板');
    } catch {
      showNotice('info', '请手动全选下方文本框中的 JSON 进行复制');
    }
  };

  const handleImportJson = async () => {
    const raw = jsonImportText.trim();
    if (!raw) {
      showNotice('danger', '请粘贴有效的 JSON 内容');
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      let importedWhitelist: string[] = [];
      let rawRules: unknown[] = [];

      if (Array.isArray(parsed)) {
        rawRules = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as { whitelistPaths?: unknown; customCleanerRules?: unknown };
        if (Array.isArray(obj.whitelistPaths)) {
          importedWhitelist = obj.whitelistPaths
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p) => p.trim());
        }
        if (Array.isArray(obj.customCleanerRules)) {
          rawRules = obj.customCleanerRules;
        }
      } else {
        throw new Error('JSON 须为规则数组或包含 whitelistPaths / customCleanerRules 的对象');
      }

      const normalizedRules: CleanerRule[] = [];
      for (const item of rawRules) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Partial<CleanerRule>;
        const name = typeof r.name === 'string' ? r.name.trim() : '';
        const paths = Array.isArray(r.paths)
          ? r.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          : [];
        if (!name || paths.length === 0) continue;
        normalizedRules.push({
          id:
            typeof r.id === 'string' && r.id.trim()
              ? r.id.trim()
              : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          description:
            typeof r.description === 'string' && r.description.trim()
              ? r.description.trim()
              : `自定义清理目录：${paths[0]}`,
          category:
            r.category && VALID_CATEGORIES.has(r.category) ? r.category : 'system',
          risk: r.risk && VALID_RISKS.has(r.risk) ? r.risk : 'moderate',
          platforms:
            Array.isArray(r.platforms) && r.platforms.length > 0
              ? r.platforms
              : ['darwin', 'win32', 'linux'],
          paths,
          cleanContentsOnly: r.cleanContentsOnly !== false,
          extensions: Array.isArray(r.extensions) ? r.extensions : undefined,
          olderThanDays:
            typeof r.olderThanDays === 'number' && r.olderThanDays > 0
              ? r.olderThanDays
              : undefined,
        });
      }

      if (importedWhitelist.length === 0 && normalizedRules.length === 0) {
        showNotice('danger', '未在 JSON 中找到有效的白名单路径或自定义规则');
        return;
      }

      const mergedWhitelist = Array.from(new Set([...whitelistPaths, ...importedWhitelist]));
      const existingRuleIds = new Set(customRules.map((r) => r.id));
      const mergedRules = [
        ...customRules,
        ...normalizedRules.filter((r) => !existingRuleIds.has(r.id)),
      ];

      await saveConfig(
        mergedWhitelist,
        mergedRules,
        `导入成功：合并 ${importedWhitelist.length} 条白名单、${normalizedRules.length} 条自定义规则`
      );
      setJsonImportText('');
      setJsonPanelMode('closed');
    } catch (err) {
      showNotice(
        'danger',
        `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  return (
    <div className="stack-md">
      {/* Top Command Bar */}
      <div
        className="card row-between"
        style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 12 }}
      >
        <div className="pill-tabs">
          <button
            type="button"
            className={`pill-tab ${subTab === 'rules' ? 'active' : ''}`}
            onClick={() => setSubTab('rules')}
          >
            系统与应用缓存
          </button>
          <button
            type="button"
            className={`pill-tab ${subTab === 'dev' ? 'active' : ''}`}
            onClick={() => setSubTab('dev')}
          >
            开发构建垃圾
          </button>
          <button
            type="button"
            className={`pill-tab ${subTab === 'config' ? 'active' : ''}`}
            onClick={() => setSubTab('config')}
          >
            白名单与自定义规则
            {whitelistPaths.length + customRules.length > 0
              ? ` (${whitelistPaths.length + customRules.length})`
              : ''}
          </button>
        </div>

        <div className="row-wrap" style={{ gap: 10 }}>
          <div
            className="row"
            style={{
              padding: '5px 10px',
              borderRadius: 10,
              background:
                deleteMode === 'permanent' ? 'var(--danger-soft)' : 'var(--bg-subtle)',
              border: `1px solid ${
                deleteMode === 'permanent' ? 'var(--danger)' : 'var(--border)'
              }`,
              fontSize: 12,
              gap: 7,
            }}
          >
            {deleteMode === 'permanent' ? (
              <ShieldAlert size={14} color="var(--danger)" aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} color="var(--success)" aria-hidden="true" />
            )}
            <span
              style={{
                fontWeight: 550,
                color:
                  deleteMode === 'permanent' ? 'var(--danger)' : 'var(--text-secondary)',
              }}
            >
              {deleteMode === 'permanent' ? '彻底删除模式' : '废纸篓安全模式'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={deleteMode === 'permanent'}
              aria-label="切换彻底删除模式"
              className={`switch danger ${deleteMode === 'permanent' ? 'on' : ''}`}
              title="切换彻底删除模式"
              onClick={() =>
                onChangeDeleteMode(deleteMode === 'trash' ? 'permanent' : 'trash')
              }
            />
          </div>

          {subTab === 'rules' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleScanRules}
              disabled={scanning}
            >
              <RefreshCw size={15} className={scanning ? 'spin' : ''} aria-hidden="true" />
              {scanning ? '正在扫描...' : scanResult ? '重新扫描' : '开始扫描缓存'}
            </button>
          )}
          {subTab === 'dev' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handlePickAndScanDev}
              disabled={devScanning}
            >
              <FolderSearch size={15} aria-hidden="true" />
              {devScanning ? '正在扫描目录...' : '选择代码目录扫描'}
            </button>
          )}
          {subTab === 'config' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setSubTab('rules');
                void handleScanRules();
              }}
              disabled={scanning}
            >
              <RefreshCw size={15} aria-hidden="true" />
              应用并重新扫描
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {lastResult && (
        <div
          className={`banner ${
            lastResult.failed.length > 0 ? 'banner-warning' : 'banner-success'
          }`}
        >
          <div className="row" style={{ gap: 8 }}>
            <CheckCircle2 size={17} aria-hidden="true" />
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              清理完成（{lastResult.mode === 'trash' ? '已移入废纸篓' : '已彻底删除'}）：成功清理{' '}
              <strong>{lastResult.deletedCount}</strong> 项，共释放{' '}
              <strong>{formatBytes(lastResult.freedBytes)}</strong>
              {lastResult.failed.length > 0
                ? `（${lastResult.failed.length} 项因权限或正被占用跳过）`
                : ''}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setLastResult(null)}
          >
            关闭
          </button>
        </div>
      )}

      {/* ==================== SUB-TAB 1: SYSTEM & APP CACHE ==================== */}
      {subTab === 'rules' && (
        <>
          {!scanResult && !scanning && (
            <div className="card empty-state" style={{ padding: '56px 24px' }}>
              <div
                aria-hidden="true"
                style={{
                  width: 60,
                  height: 60,
                  borderRadius: 16,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 4,
                }}
              >
                <Sparkles size={28} />
              </div>
              <div style={{ fontWeight: 700, fontSize: 16.5, color: 'var(--text-primary)' }}>
                一键体检可清理缓存与冗余文件
              </div>
              <div style={{ maxWidth: 480, fontSize: 13, lineHeight: 1.6 }}>
                自动适配当前操作系统（macOS / Windows），扫描系统临时缓存、Chrome/Edge
                浏览器缓存、npm/pip/Homebrew/Xcode 构建缓存与下载目录旧安装包，并按风险级别分组。
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 10 }}
                onClick={handleScanRules}
              >
                <Sparkles size={15} aria-hidden="true" />
                立即开始体检扫描
              </button>
            </div>
          )}

          {scanning && (
            <div className="card empty-state" style={{ padding: '56px 24px' }}>
              <RefreshCw size={28} className="spin" color="var(--accent)" aria-hidden="true" />
              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                正在深度扫描系统、浏览器与开发工具缓存...
              </div>
            </div>
          )}

          {scanResult && !scanning && (
            <>
              {/* Hero Reclaimable Space Banner */}
              <div
                className="card row-between"
                style={{
                  padding: '20px 22px',
                  flexWrap: 'wrap',
                  gap: 16,
                  borderColor: 'var(--border-strong)',
                }}
              >
                <div className="row-wrap" style={{ gap: 24 }}>
                  <div className="row" style={{ gap: 14 }}>
                    <div
                      aria-hidden="true"
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 14,
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Sparkles size={24} />
                    </div>
                    <div>
                      <div className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                        发现可释放空间
                      </div>
                      <div
                        style={{
                          fontSize: 30,
                          fontWeight: 800,
                          letterSpacing: '-0.025em',
                          lineHeight: 1.12,
                          color: 'var(--accent)',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatBytes(scanResult.totalSize)}
                      </div>
                    </div>
                  </div>

                  <div style={{ width: 1, height: 42, background: 'var(--border)' }} />

                  <div>
                    <div className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                      已勾选待清理
                    </div>
                    <div
                      style={{
                        fontSize: 22,
                        fontWeight: 750,
                        lineHeight: 1.2,
                        marginTop: 2,
                        color: 'var(--text-primary)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatBytes(selectedStats.bytes)}{' '}
                      <span className="muted" style={{ fontSize: 12.5, fontWeight: 500 }}>
                        ({selectedStats.paths.length} 项)
                      </span>
                    </div>
                    <div
                      className="muted"
                      style={{ fontSize: 11.5, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}
                    >
                      共命中 {scanResult.rules.length} 项规则 · 耗时{' '}
                      {formatDurationMs(scanResult.durationMs)}
                    </div>
                  </div>
                </div>

                <div className="stack-sm" style={{ alignItems: 'flex-end', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn ${deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'}`}
                    style={{ height: 40, padding: '0 18px', fontWeight: 600 }}
                    disabled={selectedStats.paths.length === 0}
                    onClick={() => setConfirmOpen(true)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {deleteMode === 'permanent' ? '彻底删除所选' : '一键安全清理'} (
                      {formatBytes(selectedStats.bytes)})
                    </span>
                  </button>
                  <span
                    className={`badge ${
                      deleteMode === 'permanent' ? 'badge-caution' : 'badge-safe'
                    }`}
                  >
                    {deleteMode === 'permanent' ? (
                      <>
                        <ShieldAlert size={11} aria-hidden="true" /> 彻底删除 · 强制二次确认
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={11} aria-hidden="true" /> 默认移入废纸篓 · 可随时还原
                      </>
                    )}
                  </span>
                </div>
              </div>

              {/* Category Filter Strip */}
              <div className="row-wrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${categoryFilter === 'all' ? 'btn-primary' : ''}`}
                  onClick={() => setCategoryFilter('all')}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  全部 ({scanResult.rules.length})
                </button>
                {(Object.keys(CLEANER_CATEGORY_LABELS) as CleanerCategory[]).map((cat) => {
                  const count = scanResult.rules.filter((r) => r.category === cat).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`btn btn-sm ${categoryFilter === cat ? 'btn-primary' : ''}`}
                      onClick={() => setCategoryFilter(cat)}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {CLEANER_CATEGORY_LABELS[cat]} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Rule Cards */}
              <div className="stack-sm">
                {visibleRules.map((rule) => {
                  const riskInfo = RISK_META[rule.risk];
                  const catVis = getCategoryVisual(rule.category);
                  const isExpanded = expandedRules.has(rule.ruleId);
                  const selectedInRule = rule.entries.filter((e) =>
                    selectedPaths.has(e.path)
                  ).length;
                  const allSelected =
                    rule.entries.length > 0 && selectedInRule === rule.entries.length;

                  return (
                    <div
                      key={rule.ruleId}
                      className="card"
                      style={{
                        padding: 0,
                        overflow: 'hidden',
                        borderColor: selectedInRule > 0 ? 'var(--border-strong)' : undefined,
                      }}
                    >
                      <div
                        className="row-between"
                        style={{ padding: '14px 18px', cursor: 'pointer' }}
                        onClick={() => toggleExpand(rule.ruleId)}
                      >
                        <div className="row" style={{ gap: 12, minWidth: 0, flex: 1 }}>
                          <input
                            type="checkbox"
                            checked={allSelected}
                            disabled={rule.entries.length === 0}
                            aria-label={`选择规则 ${rule.name}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              toggleRuleSelection(rule.ruleId, e.target.checked)
                            }
                          />
                          <div
                            aria-hidden="true"
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 9,
                              background: catVis.bg,
                              color: catVis.color,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {catVis.icon}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <strong style={{ fontSize: 14 }}>{rule.name}</strong>
                              <span className={`badge ${riskInfo.badgeClass}`} title={riskInfo.tip}>
                                {riskInfo.label}
                              </span>
                              <span className="badge badge-neutral">
                                {CLEANER_CATEGORY_LABELS[rule.category]}
                              </span>
                            </div>
                            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                              {rule.description}
                            </div>
                          </div>
                        </div>

                        <div className="row" style={{ gap: 12, flexShrink: 0, marginLeft: 12 }}>
                          <div
                            style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                          >
                            <div
                              style={{
                                fontWeight: 700,
                                fontSize: 15,
                                color:
                                  rule.totalSize > 0
                                    ? 'var(--text-primary)'
                                    : 'var(--text-muted)',
                              }}
                            >
                              {formatBytes(rule.totalSize)}
                            </div>
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              {rule.itemCount === 0
                                ? '当前干净'
                                : `已选 ${selectedInRule} / ${rule.itemCount} 项`}
                            </div>
                          </div>
                          <span className="muted" aria-hidden="true">
                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          </span>
                        </div>
                      </div>

                      {isExpanded && rule.entries.length > 0 && (
                        <div
                          style={{
                            borderTop: '1px solid var(--border)',
                            maxHeight: 280,
                            overflowY: 'auto',
                          }}
                        >
                          <table className="list-table">
                            <tbody>
                              {rule.entries.slice(0, 120).map((entry) => (
                                <tr key={entry.path}>
                                  <td style={{ width: 36 }}>
                                    <input
                                      type="checkbox"
                                      checked={selectedPaths.has(entry.path)}
                                      aria-label={`选择 ${entry.name}`}
                                      onChange={() => toggleEntrySelection(entry.path)}
                                    />
                                  </td>
                                  <td style={{ maxWidth: 420 }}>
                                    <div className="truncate" style={{ fontWeight: 500 }}>
                                      {entry.name}
                                    </div>
                                    <div className="mono muted truncate">{entry.path}</div>
                                  </td>
                                  <td
                                    style={{
                                      width: 112,
                                      textAlign: 'right',
                                      fontWeight: 600,
                                      fontVariantNumeric: 'tabular-nums',
                                    }}
                                  >
                                    {formatBytes(entry.size)}
                                  </td>
                                  <td style={{ width: 46, textAlign: 'right' }}>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-icon"
                                      aria-label={`定位 ${entry.name}`}
                                      title="在文件夹中显示"
                                      onClick={() => window.tidyApi.showItemInFolder(entry.path)}
                                    >
                                      <FolderOpen size={14} aria-hidden="true" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* ==================== SUB-TAB 2: DEV BUILD JUNK ==================== */}
      {subTab === 'dev' && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div
            className="row-between"
            style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div className="row" style={{ gap: 12 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Code2 size={19} />
              </div>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>开发者工作区构建垃圾扫描</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {devRoot
                    ? `当前目录：${devRoot}（共 ${devItems.length} 项 · ${formatBytes(devTotalBytes)}）`
                    : '扫描代码仓库中的 node_modules、target、.next、dist、.venv 等构建产物目录'}
                </div>
              </div>
            </div>
            {devItems.length > 0 && (
              <button
                type="button"
                className={`btn ${deleteMode === 'permanent' ? 'btn-danger' : 'btn-primary'}`}
                disabled={selectedStats.paths.length === 0}
                onClick={() => setConfirmOpen(true)}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                <Trash2 size={15} aria-hidden="true" />
                清理所选 ({formatBytes(selectedStats.bytes)})
              </button>
            )}
          </div>

          {devItems.length === 0 && !devScanning && (
            <div className="empty-state" style={{ padding: '52px 24px' }}>
              <div
                aria-hidden="true"
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 14,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Code2 size={26} />
              </div>
              <div style={{ fontWeight: 650, color: 'var(--text-primary)' }}>
                一键定位历史项目的巨型构建目录
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                点击上方「选择代码目录扫描」，快速释放数十 GB 闲置依赖与构建产物
              </div>
            </div>
          )}

          {devScanning && (
            <div className="empty-state" style={{ padding: '52px 24px' }}>
              <RefreshCw size={26} className="spin" color="var(--accent)" aria-hidden="true" />
              <div>正在遍历项目目录并计算体积...</div>
            </div>
          )}

          {devItems.length > 0 && !devScanning && (
            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input
                        type="checkbox"
                        aria-label="全选构建目录"
                        checked={
                          devItems.length > 0 && selectedDevPaths.size === devItems.length
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedDevPaths(new Set(devItems.map((i) => i.path)));
                          } else {
                            setSelectedDevPaths(new Set());
                          }
                        }}
                      />
                    </th>
                    <th>所属项目</th>
                    <th>类型</th>
                    <th>路径</th>
                    <th style={{ textAlign: 'right' }}>占用体积</th>
                    <th style={{ width: 48 }} />
                  </tr>
                </thead>
                <tbody>
                  {devItems.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.projectName} 的 ${item.kind}`}
                          checked={selectedDevPaths.has(item.path)}
                          onChange={() => {
                            const next = new Set(selectedDevPaths);
                            if (next.has(item.path)) next.delete(item.path);
                            else next.add(item.path);
                            setSelectedDevPaths(next);
                          }}
                        />
                      </td>
                      <td style={{ fontWeight: 600 }}>{item.projectName}</td>
                      <td>
                        <span className="badge badge-info mono">{item.kind}</span>
                      </td>
                      <td style={{ maxWidth: 360 }}>
                        <div className="mono muted truncate" title={item.path}>
                          {item.path}
                        </div>
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatBytes(item.size)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          aria-label={`定位 ${item.path}`}
                          title="在文件夹中显示"
                          onClick={() => window.tidyApi.showItemInFolder(item.path)}
                        >
                          <FolderOpen size={14} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 3: WHITELIST & CUSTOM RULES ==================== */}
      {subTab === 'config' && (
        <div className="stack-md">
          {configNotice && (
            <div className={`banner banner-${configNotice.kind}`}>
              <span>{configNotice.text}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label="关闭提示"
                onClick={() => setConfigNotice(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Path Whitelist Protection Section */}
          <div className="card stack-sm">
            <div className="card-header" style={{ marginBottom: 4 }}>
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: 'var(--success-soft)',
                    color: 'var(--success)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Shield size={17} />
                </div>
                <div>
                  <div className="card-title">
                    清理路径白名单保护
                    <span className="badge badge-safe">{whitelistPaths.length} 条</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    白名单中的目录及其子文件将在扫描中跳过，并在清理执行层强制拦截
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={savingConfig}
                onClick={handleBrowseWhitelist}
              >
                <FolderPlus size={14} aria-hidden="true" />
                浏览并加入白名单
              </button>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <input
                className="input mono"
                value={whitelistInput}
                onChange={(e) => setWhitelistInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddWhitelistInput();
                  }
                }}
                placeholder="输入需要保护的目录路径（支持 ~ 或绝对路径），如 ~/Library/Caches/ImportantApp"
              />
              <button
                type="button"
                className="btn"
                disabled={!whitelistInput.trim() || savingConfig}
                onClick={handleAddWhitelistInput}
              >
                <Plus size={14} aria-hidden="true" />
                添加路径
              </button>
            </div>

            {whitelistPaths.length === 0 ? (
              <div
                className="muted"
                style={{
                  padding: '20px 14px',
                  textAlign: 'center',
                  border: '1px dashed var(--border-strong)',
                  borderRadius: 10,
                  fontSize: 12.5,
                  background: 'var(--bg-subtle)',
                }}
              >
                暂未配置白名单目录。可将不想被自动扫描清理的缓存目录、项目目录加入此处。
              </div>
            ) : (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  overflow: 'hidden',
                }}
              >
                <table className="list-table">
                  <tbody>
                    {whitelistPaths.map((p) => (
                      <tr key={p}>
                        <td style={{ width: 32 }}>
                          <ShieldCheck size={15} color="var(--success)" aria-hidden="true" />
                        </td>
                        <td>
                          <div className="mono truncate" title={p}>
                            {p}
                          </div>
                        </td>
                        <td style={{ width: 88, textAlign: 'right' }}>
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`定位 ${p}`}
                              title="在文件夹中显示"
                              onClick={() => window.tidyApi.showItemInFolder(p)}
                            >
                              <FolderOpen size={14} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`移除白名单 ${p}`}
                              title="从白名单移除"
                              disabled={savingConfig}
                              onClick={() => void handleRemoveWhitelist(p)}
                            >
                              <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Custom Cleaner Rules Section */}
          <div className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <SlidersHorizontal size={17} />
                </div>
                <div>
                  <div className="card-title">
                    自定义清理规则
                    <span className="badge badge-info">{customRules.length} 条</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    扩展常用软件临时目录，支持 JSON 导入与导出分享
                  </div>
                </div>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${jsonPanelMode === 'export' ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setJsonPanelMode(jsonPanelMode === 'export' ? 'closed' : 'export')
                  }
                >
                  <Download size={13} aria-hidden="true" />
                  导出 JSON
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${jsonPanelMode === 'import' ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setJsonPanelMode(jsonPanelMode === 'import' ? 'closed' : 'import')
                  }
                >
                  <Upload size={13} aria-hidden="true" />
                  导入 JSON
                </button>
              </div>
            </div>

            {jsonPanelMode === 'export' && (
              <div
                className="stack-sm"
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 13 }}>当前白名单与自定义规则 JSON</strong>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={handleCopyExportJson}
                    >
                      <Copy size={13} aria-hidden="true" />
                      复制 JSON
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setJsonPanelMode('closed')}
                    >
                      收起
                    </button>
                  </div>
                </div>
                <textarea
                  className="textarea mono"
                  readOnly
                  value={exportedJson}
                  style={{ minHeight: 140 }}
                />
              </div>
            )}

            {jsonPanelMode === 'import' && (
              <div
                className="stack-sm"
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 13 }}>
                    粘贴规则 JSON（支持导出对象或 CleanerRule[] 数组）
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setJsonPanelMode('closed')}
                  >
                    取消
                  </button>
                </div>
                <textarea
                  className="textarea mono"
                  value={jsonImportText}
                  onChange={(e) => setJsonImportText(e.target.value)}
                  placeholder='{"whitelistPaths": ["/path/to/keep"], "customCleanerRules": [{"name": "我的临时缓存", "paths": ["~/tmp"], "risk": "safe"}]}'
                  style={{ minHeight: 130 }}
                />
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!jsonImportText.trim() || savingConfig}
                    onClick={handleImportJson}
                  >
                    <Upload size={13} aria-hidden="true" />
                    确认导入并合并保存
                  </button>
                </div>
              </div>
            )}

            {/* Add Custom Rule Form */}
            <form
              onSubmit={handleAddCustomRule}
              className="stack-sm"
              style={{
                padding: 16,
                borderRadius: 12,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="grid-2" style={{ gap: 10 }}>
                <div className="stack-sm" style={{ gap: 5 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>规则名称 *</label>
                  <input
                    className="input"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="例如：微信临时缓存 / Figma 导出暂存"
                  />
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="stack-sm" style={{ gap: 5 }}>
                    <label style={{ fontSize: 12, fontWeight: 600 }}>风险等级</label>
                    <select
                      className="select"
                      value={ruleRisk}
                      onChange={(e) => setRuleRisk(e.target.value as RiskLevel)}
                    >
                      <option value="safe">安全可清 (safe)</option>
                      <option value="moderate">建议核对 (moderate)</option>
                      <option value="caution">谨慎清理 (caution)</option>
                    </select>
                  </div>
                  <div className="stack-sm" style={{ gap: 5 }}>
                    <label style={{ fontSize: 12, fontWeight: 600 }}>所属分类</label>
                    <select
                      className="select"
                      value={ruleCategory}
                      onChange={(e) => setRuleCategory(e.target.value as CleanerCategory)}
                    >
                      {(Object.keys(CLEANER_CATEGORY_LABELS) as CleanerCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {CLEANER_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="stack-sm" style={{ gap: 5 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>目标目录路径 *</label>
                <div className="row" style={{ gap: 8 }}>
                  <input
                    className="input mono"
                    value={rulePath}
                    onChange={(e) => setRulePath(e.target.value)}
                    placeholder="点击右侧浏览目录或手动输入路径，如 ~/Downloads/TempExports"
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={handleBrowseRulePath}
                  >
                    <FolderSearch size={14} aria-hidden="true" />
                    选择目录
                  </button>
                </div>
              </div>

              <div className="stack-sm" style={{ gap: 5 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>规则说明（可选）</label>
                <input
                  className="input"
                  value={ruleDesc}
                  onChange={(e) => setRuleDesc(e.target.value)}
                  placeholder="简要描述该目录用途与清理影响，方便后续核对"
                />
              </div>

              <div className="row-between" style={{ flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                <label
                  className="row"
                  style={{
                    gap: 7,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={ruleCleanContentsOnly}
                    onChange={(e) => setRuleCleanContentsOnly(e.target.checked)}
                  />
                  仅清理目录内的子文件/子文件夹（保留该根目录本身）
                </label>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!ruleName.trim() || !rulePath.trim() || savingConfig}
                >
                  <Plus size={15} aria-hidden="true" />
                  添加自定义规则
                </button>
              </div>
            </form>

            {/* Custom Rules List */}
            {customRules.length === 0 ? (
              <div
                className="muted"
                style={{
                  padding: '20px 14px',
                  textAlign: 'center',
                  border: '1px dashed var(--border-strong)',
                  borderRadius: 10,
                  fontSize: 12.5,
                  background: 'var(--bg-subtle)',
                }}
              >
                暂未添加自定义清理规则。填写上方表单即可扩展专属扫描目录。
              </div>
            ) : (
              <div className="stack-sm">
                {customRules.map((rule) => {
                  const riskInfo = RISK_META[rule.risk] || RISK_META.moderate;
                  return (
                    <div
                      key={rule.id}
                      className="row-between"
                      style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-app)',
                        gap: 12,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <strong style={{ fontSize: 13.5 }}>{rule.name}</strong>
                          <span className={`badge ${riskInfo.badgeClass}`}>
                            {riskInfo.label}
                          </span>
                          <span className="badge badge-neutral">
                            {CLEANER_CATEGORY_LABELS[rule.category] || rule.category}
                          </span>
                        </div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          {rule.description}
                        </div>
                        <div className="mono muted truncate" style={{ marginTop: 4 }}>
                          {rule.paths.join(' · ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        aria-label={`删除自定义规则 ${rule.name}`}
                        title="删除自定义规则"
                        disabled={savingConfig}
                        onClick={() => void handleRemoveCustomRule(rule.id)}
                      >
                        <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={confirmOpen}
        mode={deleteMode}
        itemCount={selectedStats.paths.length}
        totalBytes={selectedStats.bytes}
        samplePaths={selectedStats.paths}
        busy={cleaning}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
