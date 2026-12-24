import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Database,
  Monitor,
  Moon,
  Palette,
  PlugZap,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AIConnectionTestResult,
  AppSettings,
  ThumbnailCacheStats,
} from '../types/electron';
import { formatBytes } from '../utils/format';
import { useToast } from './ToastProvider';

interface SettingsViewProps {
  settings: AppSettings;
  isMac: boolean;
  onSave: (next: AppSettings) => Promise<void>;
}

const THUMB_CACHE_CAP_BYTES = 150 * 1024 * 1024; // 150 MB cap

const AI_PRESETS = [
  {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    name: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
  },
];

const PREF_ROW_STYLE: React.CSSProperties = {
  padding: '14px 20px',
  borderTop: '1px solid var(--border)',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  isMac,
  onSave,
}) => {
  const toast = useToast();
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<AIConnectionTestResult | null>(null);

  const [cacheStats, setCacheStats] = useState<ThumbnailCacheStats | null>(null);
  const [loadingCache, setLoadingCache] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);

  const opacityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    return () => {
      if (opacityTimerRef.current) {
        clearTimeout(opacityTimerRef.current);
      }
    };
  }, []);

  const loadCacheStats = useCallback(async () => {
    setLoadingCache(true);
    try {
      const stats = await window.tidyApi.getThumbnailCacheStats();
      setCacheStats(stats);
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingCache(false);
    }
  }, []);

  useEffect(() => {
    void loadCacheStats();
  }, [loadCacheStats]);

  const saveImmediate = async (next: AppSettings, toastMsg?: string) => {
    setDraft(next);
    try {
      await onSave(next);
      if (toastMsg) {
        toast.success(toastMsg);
      }
    } catch (err) {
      toast.error(`保存设置失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleOpacityChange = (value: number) => {
    const clamped = Math.min(1, Math.max(0.45, Math.round(value * 100) / 100));
    const next: AppSettings = { ...draft, petOpacity: clamped };
    setDraft(next);
    if (opacityTimerRef.current) clearTimeout(opacityTimerRef.current);
    opacityTimerRef.current = setTimeout(() => {
      void onSave(next);
    }, 120);
  };

  const handleOpacityCommit = () => {
    if (opacityTimerRef.current) {
      clearTimeout(opacityTimerRef.current);
      opacityTimerRef.current = null;
    }
    void saveImmediate(draft, `桌宠透明度已调整为 ${Math.round((draft.petOpacity ?? 1) * 100)}%`);
  };

  const handleSaveAiConfig = async () => {
    setSavingAi(true);
    try {
      await onSave(draft);
      toast.success('AI 接口配置已保存');
    } catch (err) {
      toast.error(`保存 AI 配置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingAi(false);
    }
  };

  const handleTestAiConnection = async () => {
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await window.tidyApi.testAiConnection(draft.aiConfig);
      setAiTestResult(res);
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      const msg = `测试连接出错：${err instanceof Error ? err.message : String(err)}`;
      setAiTestResult({ ok: false, latencyMs: 0, message: msg });
      toast.error(msg);
    } finally {
      setTestingAi(false);
    }
  };

  const handleClearThumbnailCache = async () => {
    setClearingCache(true);
    try {
      const res = await window.tidyApi.clearThumbnailCache();
      await loadCacheStats();
      if (res.removedFiles > 0) {
        toast.success(
          `已清空缩略图缓存：移除 ${res.removedFiles} 个文件，释放 ${formatBytes(res.freedBytes)}`
        );
      } else {
        toast.info('缩略图缓存当前为空，无需清理');
      }
    } catch (err) {
      toast.error(`清空缓存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setClearingCache(false);
    }
  };

  const petOpacityPct = Math.round((draft.petOpacity ?? 1) * 100);
  const cacheUsedBytes = cacheStats?.totalBytes ?? 0;
  const cacheUsagePct = Math.min(100, (cacheUsedBytes / THUMB_CACHE_CAP_BYTES) * 100);

  return (
    <div className="stack-md" style={{ maxWidth: 840 }}>
      {/* Section 1: Appearance & Theme */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{ padding: '14px 20px', background: 'var(--bg-subtle)' }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Palette size={15} />
            </div>
            <div>
              <div style={{ fontWeight: 650, fontSize: 14 }}>外观与主题</div>
            </div>
          </div>
          <span className="muted" style={{ fontSize: 11.5 }}>
            选项更改即时生效
          </span>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>界面色彩主题</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              在清透明亮与深邃暗色桌面风格之间自由切换
            </div>
          </div>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${draft.theme === 'light' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'light' }, '已切换为明亮主题')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Sun size={13} aria-hidden="true" /> 明亮
              </span>
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.theme === 'dark' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'dark' }, '已切换为深色主题')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Moon size={13} aria-hidden="true" /> 深色
              </span>
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.theme === 'dev' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'dev' }, '已切换为「极客终端」程序员风格')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Terminal size={13} aria-hidden="true" /> 极客终端
              </span>
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.theme === 'system' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'system' }, '已切换为跟随系统主题')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Monitor size={13} aria-hidden="true" /> 跟随系统
              </span>
            </button>
          </div>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>毛玻璃材质质感</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              开启原生毛玻璃半透明磨砂与极光折射层，支持随时调整通透度
            </div>
          </div>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${(draft.surfaceStyle ?? 'frosted') === 'frosted' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate(
                  { ...draft, surfaceStyle: 'frosted' },
                  '已切换为「标准毛玻璃」质感'
                )
              }
            >
              标准毛玻璃
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.surfaceStyle === 'crystal' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate(
                  { ...draft, surfaceStyle: 'crystal' },
                  '已切换为「通透水晶」质感'
                )
              }
            >
              通透水晶
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.surfaceStyle === 'solid' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate(
                  { ...draft, surfaceStyle: 'solid' },
                  '已切换为「经典纯色」质感'
                )
              }
            >
              经典纯色
            </button>
          </div>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>主题强调色</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              清爽无紫配色方案，实时同步按钮、选中态与毛玻璃极光色温
            </div>
          </div>
          <div className="pill-tabs">
            {(
              [
                { id: 'ocean', label: '极光海蓝', dot: '#0284c7' },
                { id: 'emerald', label: '翡翠青绿', dot: '#059669' },
                { id: 'amber', label: '琥珀暖金', dot: '#d97706' },
                { id: 'graphite', label: '石墨极简', dot: '#475569' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`pill-tab ${(draft.accentColor ?? 'ocean') === opt.id ? 'active' : ''}`}
                onClick={() =>
                  void saveImmediate(
                    { ...draft, accentColor: opt.id },
                    `主题强调色已切换为「${opt.label}」`
                  )
                }
              >
                <span className="row" style={{ gap: 6 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: opt.dot,
                      display: 'inline-block',
                      boxShadow: `0 0 0 2px ${opt.dot}26`,
                    }}
                  />
                  {opt.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Section 2: Desktop Pet */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{ padding: '14px 20px', background: 'var(--bg-subtle)' }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: 'var(--warning-soft)',
                color: 'var(--warning)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={15} />
            </div>
            <div style={{ fontWeight: 650, fontSize: 14 }}>桌面悬浮监控（桌宠）</div>
          </div>
          <span className={`badge ${draft.showDesktopPet ? 'badge-safe' : 'badge-neutral'}`}>
            {draft.showDesktopPet ? '显示中' : '已隐藏'}
          </span>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>开启桌面悬浮监控桌宠</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              实时感知内存 / CPU / 磁盘负载并变换状态，支持自由拖动与一键清理
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.showDesktopPet}
            aria-label="开启桌面悬浮监控桌宠"
            className={`switch ${draft.showDesktopPet ? 'on' : ''}`}
            onClick={() => {
              const nextVal = !draft.showDesktopPet;
              void saveImmediate(
                { ...draft, showDesktopPet: nextVal },
                nextVal ? '已开启桌面悬浮监控桌宠' : '已隐藏桌面悬浮监控桌宠'
              );
            }}
          />
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>桌宠外观皮肤</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              也可右键桌宠快捷切换皮肤，窗口尺寸将自动适配
            </div>
          </div>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${draft.petSkin === 'cat' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'cat' }, '桌宠已切换为「小猫盘灵」')
              }
            >
              小猫盘灵
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.petSkin === 'orb' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'orb' }, '桌宠已切换为「能量光球」')
              }
            >
              能量光球
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.petSkin === 'pill' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'pill' }, '桌宠已切换为「极简胶囊」')
              }
            >
              极简胶囊
            </button>
          </div>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>桌宠透明度</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              调整桌面悬浮可见度（45%–100%），鼠标悬停时自动提升清晰度
            </div>
          </div>
          <div className="row" style={{ gap: 10, minWidth: 210 }}>
            <input
              type="range"
              aria-label="桌宠透明度"
              className="range-slider"
              min={45}
              max={100}
              step={1}
              value={petOpacityPct}
              onChange={(e) => handleOpacityChange(Number(e.target.value) / 100)}
              onPointerUp={handleOpacityCommit}
              onKeyUp={handleOpacityCommit}
              style={{ flex: 1 }}
            />
            <span
              className="mono"
              style={{
                width: 44,
                textAlign: 'right',
                fontWeight: 650,
                fontSize: 12.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {petOpacityPct}%
            </span>
          </div>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>靠边自动吸附</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              拖动桌宠靠近屏幕边缘时自动贴合对齐，防止拖出可视区域
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.petSnapToEdge}
            aria-label="靠边自动吸附"
            className={`switch ${draft.petSnapToEdge ? 'on' : ''}`}
            onClick={() => {
              const nextVal = !draft.petSnapToEdge;
              void saveImmediate(
                { ...draft, petSnapToEdge: nextVal },
                nextVal ? '已开启桌宠靠边自动吸附' : '已关闭桌宠靠边自动吸附'
              );
            }}
          />
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>锁定桌宠位置</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              固定在当前屏幕坐标，避免日常操作误触拖动
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.petLocked}
            aria-label="锁定桌宠位置"
            className={`switch ${draft.petLocked ? 'on' : ''}`}
            onClick={() => {
              const nextVal = !draft.petLocked;
              void saveImmediate(
                { ...draft, petLocked: nextVal },
                nextVal ? '已锁定桌宠位置' : '已解锁桌宠位置'
              );
            }}
          />
        </div>
      </div>

      {/* Section 3: System Tray & Safety Delete Strategy */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{ padding: '14px 20px', background: 'var(--bg-subtle)' }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: 'var(--success-soft)',
                color: 'var(--success)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Shield size={15} />
            </div>
            <div style={{ fontWeight: 650, fontSize: 14 }}>系统托盘与清理安全策略</div>
          </div>
          <span
            className={`badge ${draft.deleteMode === 'trash' ? 'badge-safe' : 'badge-caution'}`}
          >
            {draft.deleteMode === 'trash' ? '废纸篓安全保护' : '彻底删除模式'}
          </span>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>默认文件删除方式</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              强烈建议保持「移入废纸篓」；切换为「彻底删除」时每次清理均强制二次确认
            </div>
          </div>
          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${draft.deleteMode === 'trash' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate(
                  { ...draft, deleteMode: 'trash' },
                  '已切换为废纸篓安全模式'
                )
              }
            >
              移入废纸篓（推荐）
            </button>
            <button
              type="button"
              className={`pill-tab ${draft.deleteMode === 'permanent' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate(
                  { ...draft, deleteMode: 'permanent' },
                  '已切换为彻底删除模式（清理前将强制二次确认）'
                )
              }
            >
              彻底删除
            </button>
          </div>
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>开机自动启动 TidyDisk</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              登录系统时静默启动，配合托盘驻留与自动整理守护实现全天候无感维护
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.autoLaunch}
            aria-label="开机自动启动 TidyDisk"
            className={`switch ${draft.autoLaunch ? 'on' : ''}`}
            onClick={() => {
              const nextVal = !draft.autoLaunch;
              void saveImmediate(
                { ...draft, autoLaunch: nextVal },
                nextVal ? '已开启开机自动启动' : '已关闭开机自动启动'
              );
            }}
          />
        </div>

        <div className="row-between" style={PREF_ROW_STYLE}>
          <div style={{ paddingRight: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              关闭窗口时最小化到系统托盘 / 菜单栏
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              关闭主窗口后保持后台轻量驻留，可随时查看内存与磁盘剩余空间
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.minimizeToTray}
            aria-label="关闭窗口时最小化到系统托盘"
            className={`switch ${draft.minimizeToTray ? 'on' : ''}`}
            onClick={() => {
              const nextVal = !draft.minimizeToTray;
              void saveImmediate(
                { ...draft, minimizeToTray: nextVal },
                nextVal ? '关闭窗口时将最小化到托盘' : '关闭窗口时将直接退出应用'
              );
            }}
          />
        </div>

        {isMac && (
          <div className="row-between" style={PREF_ROW_STYLE}>
            <div style={{ paddingRight: 16 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                macOS 顶部菜单栏实时显示内存占用 %
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                在顶部状态栏图标旁展示当前内存使用百分比
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draft.showTrayStats}
              aria-label="macOS 顶部菜单栏实时显示内存占用"
              className={`switch ${draft.showTrayStats ? 'on' : ''}`}
              onClick={() => {
                const nextVal = !draft.showTrayStats;
                void saveImmediate(
                  { ...draft, showTrayStats: nextVal },
                  nextVal ? '已在菜单栏显示内存百分比' : '已隐藏菜单栏内存百分比'
                );
              }}
            />
          </div>
        )}
      </div>

      {/* Section 4: Thumbnail Cache Management with Visual Storage Bar */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{ padding: '14px 20px', background: 'var(--bg-subtle)' }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Database size={15} />
            </div>
            <div style={{ fontWeight: 650, fontSize: 14 }}>缩略图缓存管理</div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => void loadCacheStats()}
            disabled={loadingCache}
            title="刷新缓存统计"
          >
            <RefreshCw size={13} className={loadingCache ? 'spin' : ''} aria-hidden="true" />
            刷新
          </button>
        </div>

        <div className="stack-sm" style={{ padding: '16px 20px', borderTop: '1px solid var(--border)' }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div style={{ fontVariantNumeric: 'tabular-nums' }}>
              <div className="row" style={{ gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>
                  {cacheStats ? formatBytes(cacheStats.totalBytes) : '--'}
                </span>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  / 150 MB 自动上限 ·{' '}
                  {cacheStats ? `${cacheStats.fileCount.toLocaleString()} 个缓存文件` : '统计中...'}
                </span>
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                用于加速画廊、快速查找及 HEIC / 视频 / PDF 缩略图加载，清空后按需自动重建
              </div>
            </div>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleClearThumbnailCache()}
              disabled={clearingCache || (cacheStats !== null && cacheStats.fileCount === 0)}
            >
              <Trash2 size={14} aria-hidden="true" />
              {clearingCache ? '清空中...' : '清空缩略图缓存'}
            </button>
          </div>

          {/* Visual Cache Usage Bar */}
          <div className="stack-sm" style={{ gap: 5, marginTop: 4 }}>
            <div className="progress-track" style={{ height: 8 }}>
              <div
                className="progress-fill"
                style={{
                  width: `${cacheUsagePct}%`,
                  background:
                    cacheUsagePct > 85
                      ? 'var(--warning)'
                      : 'var(--accent)',
                  borderRadius: 99,
                }}
              />
            </div>
            <div
              className="row-between muted"
              style={{ fontSize: 11.5, fontVariantNumeric: 'tabular-nums' }}
            >
              <span>已使用 {cacheUsagePct.toFixed(1)}% 配额</span>
              <span>超过 150 MB 或 14 天未访问将自动 LRU 回收</span>
            </div>
          </div>
        </div>
      </div>

      {/* Section 5: AI Smart Organize Interface */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row-between"
          style={{ padding: '14px 20px', background: 'var(--bg-subtle)' }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div
              aria-hidden="true"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Bot size={16} />
            </div>
            <div>
              <div style={{ fontWeight: 650, fontSize: 14 }}>
                AI 智能整理接口（OpenAI 兼容协议）
              </div>
            </div>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <span className={`badge ${draft.aiConfig.enabled ? 'badge-safe' : 'badge-neutral'}`}>
              {draft.aiConfig.enabled ? '已启用' : '未启用'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={draft.aiConfig.enabled}
              aria-label="启用 AI 智能整理接口"
              className={`switch ${draft.aiConfig.enabled ? 'on' : ''}`}
              onClick={() => {
                const nextEnabled = !draft.aiConfig.enabled;
                void saveImmediate(
                  {
                    ...draft,
                    aiConfig: { ...draft.aiConfig, enabled: nextEnabled },
                  },
                  nextEnabled ? '已启用 AI 智能整理接口' : '已停用 AI 智能整理接口'
                );
              }}
            />
          </div>
        </div>

        <div className="stack-md" style={{ padding: '16px 20px', borderTop: '1px solid var(--border)' }}>
          <div className="banner banner-info" style={{ fontSize: 12.5 }}>
            <div className="row" style={{ gap: 8 }}>
              <Terminal size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span>
                隐私保护：调用 AI 智能整理时，仅发送<strong>文件名、扩展名、体积与日期</strong>
                元数据，绝不上传文件内容。支持本地 Ollama 离线运行。
              </span>
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 8 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
              预设服务商：
            </span>
            {AI_PRESETS.map((preset) => {
              const isSelected = draft.aiConfig.baseUrl === preset.baseUrl;
              return (
                <button
                  key={preset.name}
                  type="button"
                  className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setAiTestResult(null);
                    setDraft({
                      ...draft,
                      aiConfig: {
                        ...draft.aiConfig,
                        enabled: true,
                        baseUrl: preset.baseUrl,
                        model: preset.model,
                      },
                    });
                  }}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>

          <div className="grid-2">
            <div className="stack-sm" style={{ gap: 6 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>API Base URL</label>
              <input
                className="input mono"
                value={draft.aiConfig.baseUrl}
                onChange={(e) => {
                  setAiTestResult(null);
                  setDraft({
                    ...draft,
                    aiConfig: { ...draft.aiConfig, baseUrl: e.target.value },
                  });
                }}
                placeholder="https://api.openai.com/v1"
              />
            </div>

            <div className="stack-sm" style={{ gap: 6 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>模型名称 (Model)</label>
              <input
                className="input mono"
                value={draft.aiConfig.model}
                onChange={(e) => {
                  setAiTestResult(null);
                  setDraft({
                    ...draft,
                    aiConfig: { ...draft.aiConfig, model: e.target.value },
                  });
                }}
                placeholder="gpt-4o-mini / qwen2.5:7b"
              />
            </div>
          </div>

          <div className="stack-sm" style={{ gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>
              API Key（使用本地 Ollama 时可留空）
            </label>
            <input
              type="password"
              className="input mono"
              value={draft.aiConfig.apiKey}
              onChange={(e) => {
                setAiTestResult(null);
                setDraft({
                  ...draft,
                  aiConfig: { ...draft.aiConfig, apiKey: e.target.value },
                });
              }}
              placeholder="sk-..."
            />
          </div>

          <div className="stack-sm" style={{ gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>
              自定义整理偏好提示词（可选）
            </label>
            <textarea
              className="textarea"
              value={draft.aiConfig.customPrompt || ''}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  aiConfig: { ...draft.aiConfig, customPrompt: e.target.value },
                })
              }
              placeholder="例如：把发票、账单类 PDF 单独放到「财务票据」目录，不要修改原始文件名"
            />
          </div>

          {aiTestResult && (
            <div className={`banner ${aiTestResult.ok ? 'banner-success' : 'banner-danger'}`}>
              <div className="row" style={{ gap: 8 }}>
                {aiTestResult.ok ? (
                  <CheckCircle2 size={16} aria-hidden="true" />
                ) : (
                  <XCircle size={16} aria-hidden="true" />
                )}
                <span>{aiTestResult.message}</span>
              </div>
              {aiTestResult.latencyMs > 0 && (
                <span
                  className={`badge ${aiTestResult.ok ? 'badge-safe' : 'badge-caution'}`}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {aiTestResult.latencyMs} ms
                </span>
              )}
            </div>
          )}

          <div
            className="row-between"
            style={{
              paddingTop: 12,
              borderTop: '1px solid var(--border)',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span className="muted" style={{ fontSize: 12 }}>
              修改接口字段后请点击右侧「保存配置」持久化
            </span>
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => void handleTestAiConnection()}
                disabled={testingAi || !draft.aiConfig.baseUrl.trim()}
              >
                {testingAi ? (
                  <RefreshCw size={15} className="spin" aria-hidden="true" />
                ) : (
                  <PlugZap size={15} aria-hidden="true" />
                )}
                {testingAi ? '正在测试...' : '测试连接'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveAiConfig()}
                disabled={savingAi}
              >
                <Save size={15} aria-hidden="true" />
                {savingAi ? '保存中...' : '保存配置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
