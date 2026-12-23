import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Database,
  Moon,
  PlugZap,
  RefreshCw,
  Save,
  Shield,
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

  return (
    <div className="stack-md" style={{ maxWidth: 820 }}>
      {/* General, Desktop Pet & Tray Settings */}
      <div className="card stack-md">
        <div className="row-between">
          <div className="card-title">
            <Terminal size={17} color="var(--accent)" />
            托盘、桌宠与运行行为
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            开关与选项即时生效
          </span>
        </div>

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>开启桌面悬浮监控（桌宠）</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              在桌面悬浮一只可爱的实时监控小宠，根据内存/CPU/磁盘状态变换表情，支持自由拖动与一键清理
            </div>
          </div>
          <button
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

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>桌宠外观皮肤</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              也可直接右键点击桌宠快速切换皮肤，窗口尺寸会随皮肤自动适配
            </div>
          </div>
          <div className="pill-tabs">
            <button
              className={`pill-tab ${draft.petSkin === 'cat' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'cat' }, '桌宠已切换为「小猫盘灵」')
              }
            >
              小猫盘灵
            </button>
            <button
              className={`pill-tab ${draft.petSkin === 'orb' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'orb' }, '桌宠已切换为「能量光球」')
              }
            >
              能量光球
            </button>
            <button
              className={`pill-tab ${draft.petSkin === 'pill' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, petSkin: 'pill' }, '桌宠已切换为「极简胶囊」')
              }
            >
              极简胶囊
            </button>
          </div>
        </div>

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>桌宠透明度</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              调整桌宠在桌面的可见度（45%–100%），鼠标悬停时会自动提高清晰度
            </div>
          </div>
          <div className="row" style={{ gap: 10, minWidth: 200 }}>
            <input
              type="range"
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
              style={{ width: 42, textAlign: 'right', fontWeight: 600, fontSize: 12.5 }}
            >
              {petOpacityPct}%
            </span>
          </div>
        </div>

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>靠边自动吸附</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              拖动桌宠靠近屏幕四周边缘时自动吸附对齐，并防止移出屏幕可视区域
            </div>
          </div>
          <button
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

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>锁定桌宠位置</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              开启后固定在当前屏幕坐标，防止日常操作误拖
            </div>
          </div>
          <button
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

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>开机自动启动 TidyDisk</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              系统登录时自动启动 TidyDisk，配合下方托盘驻留与目录自动整理守护实现全天候无感整理
            </div>
          </div>
          <button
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

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>关闭主窗口时最小化到系统托盘 / 顶部菜单栏</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              开启后，关闭窗口不会彻底退出，可随时在托盘查看内存与磁盘剩余空间
            </div>
          </div>
          <button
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
          <div className="row-between">
            <div>
              <div style={{ fontWeight: 600 }}>macOS 顶部菜单栏实时显示内存占用 %</div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                在顶部状态栏图标旁展示当前内存百分比
              </div>
            </div>
            <button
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

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>界面主题</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              切换明亮或深色桌面主题
            </div>
          </div>
          <div className="pill-tabs">
            <button
              className={`pill-tab ${draft.theme === 'light' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'light' }, '已切换为明亮主题')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Sun size={13} /> 明亮
              </span>
            </button>
            <button
              className={`pill-tab ${draft.theme === 'dark' ? 'active' : ''}`}
              onClick={() =>
                void saveImmediate({ ...draft, theme: 'dark' }, '已切换为深色主题')
              }
            >
              <span className="row" style={{ gap: 5 }}>
                <Moon size={13} /> 深色
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Safety Strategy */}
      <div className="card stack-md">
        <div className="card-title">
          <Shield size={17} color="var(--success)" />
          默认清理安全策略
        </div>

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>文件删除方式</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              强烈建议保持默认“移入废纸篓/回收站”；若切换为“彻底删除”，每次清理都将强制弹出二次确认
            </div>
          </div>
          <div className="pill-tabs">
            <button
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
      </div>

      {/* Thumbnail Cache Management */}
      <div className="card stack-md">
        <div className="row-between">
          <div className="card-title">
            <Database size={17} color="#0ea5e9" />
            缩略图缓存管理
          </div>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => void loadCacheStats()}
            disabled={loadingCache}
            title="刷新缓存统计"
          >
            <RefreshCw size={13} className={loadingCache ? 'spin' : ''} />
            刷新
          </button>
        </div>

        <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>
              已缓存{' '}
              <span className="mono">
                {cacheStats ? cacheStats.fileCount.toLocaleString() : '--'}
              </span>{' '}
              个缩略图与预览文件 · 占用{' '}
              <span className="mono">
                {cacheStats ? formatBytes(cacheStats.totalBytes) : '--'}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              用于加速画廊、快速查找及 HEIC/视频/PDF 缩略图加载，清空后会在下次浏览时按需重新生成
            </div>
          </div>
          <button
            className="btn btn-sm"
            onClick={() => void handleClearThumbnailCache()}
            disabled={clearingCache || (cacheStats !== null && cacheStats.fileCount === 0)}
          >
            <Trash2 size={14} />
            {clearingCache ? '清空中...' : '清空缩略图缓存'}
          </button>
        </div>
      </div>

      {/* AI Smart Organize Provider */}
      <div className="card stack-md">
        <div className="row-between">
          <div className="card-title">
            <Bot size={17} color="#8b5cf6" />
            AI 智能文件整理接口（OpenAI 兼容协议）
          </div>
          <button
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

        <div className="banner banner-info">
          <span>
            隐私保护：调用 AI 智能整理时，仅发送<strong>文件名、扩展名、体积与日期</strong>
            等元数据，绝不上传任何文件内容。支持本地 Ollama 完全离线运行。
          </span>
        </div>

        <div className="row-wrap">
          <span className="muted" style={{ fontSize: 12 }}>
            快速填入模板：
          </span>
          {AI_PRESETS.map((preset) => (
            <button
              key={preset.name}
              className="btn btn-sm"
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
          ))}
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
              {aiTestResult.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              <span>{aiTestResult.message}</span>
            </div>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button
            className="btn"
            onClick={() => void handleTestAiConnection()}
            disabled={testingAi || !draft.aiConfig.baseUrl.trim()}
          >
            {testingAi ? <RefreshCw size={15} className="spin" /> : <PlugZap size={15} />}
            {testingAi ? '正在测试...' : '测试连接'}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => void handleSaveAiConfig()}
            disabled={savingAi}
          >
            <Save size={15} />
            {savingAi ? '保存中...' : '保存 AI 配置'}
          </button>
        </div>
      </div>
    </div>
  );
};
