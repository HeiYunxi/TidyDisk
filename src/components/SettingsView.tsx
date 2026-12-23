import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, Moon, Save, Shield, Sun, Terminal } from 'lucide-react';
import type { AppSettings } from '../types/electron';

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
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack-md" style={{ maxWidth: 820 }}>
      {savedToast && (
        <div className="banner banner-success">
          <div className="row">
            <CheckCircle2 size={16} />
            <span>设置已保存并立即生效</span>
          </div>
        </div>
      )}

      {/* General & Tray Settings */}
      <div className="card stack-md">
        <div className="card-title">
          <Terminal size={17} color="var(--accent)" />
          托盘、外观与运行行为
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
            onClick={() =>
              setDraft({ ...draft, showDesktopPet: !draft.showDesktopPet })
            }
          />
        </div>

        <div className="row-between">
          <div>
            <div style={{ fontWeight: 600 }}>桌宠外观皮肤</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              也可直接右键点击桌宠快速切换皮肤
            </div>
          </div>
          <div className="pill-tabs">
            <button
              className={`pill-tab ${draft.petSkin === 'cat' ? 'active' : ''}`}
              onClick={() => setDraft({ ...draft, petSkin: 'cat' })}
            >
              小猫盘灵
            </button>
            <button
              className={`pill-tab ${draft.petSkin === 'orb' ? 'active' : ''}`}
              onClick={() => setDraft({ ...draft, petSkin: 'orb' })}
            >
              能量光球
            </button>
            <button
              className={`pill-tab ${draft.petSkin === 'pill' ? 'active' : ''}`}
              onClick={() => setDraft({ ...draft, petSkin: 'pill' })}
            >
              极简胶囊
            </button>
          </div>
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
            onClick={() => setDraft({ ...draft, petLocked: !draft.petLocked })}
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
            onClick={() =>
              setDraft({ ...draft, autoLaunch: !draft.autoLaunch })
            }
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
            onClick={() =>
              setDraft({ ...draft, minimizeToTray: !draft.minimizeToTray })
            }
          />
        </div>

        {isMac && (
          <div className="row-between">
            <div>
              <div style={{ fontWeight: 600 }}>macOS 顶部菜单栏实时显示内存占用 %</div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                在顶部状态栏图标旁展示当前内存百分比（每 5 秒刷新一次）
              </div>
            </div>
            <button
              className={`switch ${draft.showTrayStats ? 'on' : ''}`}
              onClick={() =>
                setDraft({ ...draft, showTrayStats: !draft.showTrayStats })
              }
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
              onClick={() => setDraft({ ...draft, theme: 'light' })}
            >
              <span className="row" style={{ gap: 5 }}>
                <Sun size={13} /> 明亮
              </span>
            </button>
            <button
              className={`pill-tab ${draft.theme === 'dark' ? 'active' : ''}`}
              onClick={() => setDraft({ ...draft, theme: 'dark' })}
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
              onClick={() => setDraft({ ...draft, deleteMode: 'trash' })}
            >
              移入废纸篓（推荐）
            </button>
            <button
              className={`pill-tab ${draft.deleteMode === 'permanent' ? 'active' : ''}`}
              onClick={() => setDraft({ ...draft, deleteMode: 'permanent' })}
            >
              彻底删除
            </button>
          </div>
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
            onClick={() =>
              setDraft({
                ...draft,
                aiConfig: { ...draft.aiConfig, enabled: !draft.aiConfig.enabled },
              })
            }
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
              onClick={() =>
                setDraft({
                  ...draft,
                  aiConfig: {
                    ...draft.aiConfig,
                    enabled: true,
                    baseUrl: preset.baseUrl,
                    model: preset.model,
                  },
                })
              }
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
              onChange={(e) =>
                setDraft({
                  ...draft,
                  aiConfig: { ...draft.aiConfig, baseUrl: e.target.value },
                })
              }
              placeholder="https://api.openai.com/v1"
            />
          </div>

          <div className="stack-sm" style={{ gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>模型名称 (Model)</label>
            <input
              className="input mono"
              value={draft.aiConfig.model}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  aiConfig: { ...draft.aiConfig, model: e.target.value },
                })
              }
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
            onChange={(e) =>
              setDraft({
                ...draft,
                aiConfig: { ...draft.aiConfig, apiKey: e.target.value },
              })
            }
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
      </div>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
          <Save size={15} />
          {saving ? '保存中...' : '保存全部设置'}
        </button>
      </div>
    </div>
  );
};
