import fs from 'fs';
import path from 'path';
import {
  AccentColor,
  AppSettings,
  SurfaceStyle,
  TerminalCommandCategory,
  TerminalCommandPreset,
  ThemeMode,
} from './types';

export const PET_OPACITY_MIN = 0.45;
export const PET_OPACITY_MAX = 1.0;

export function normalizeTheme(value: unknown): ThemeMode {
  if (value === 'light' || value === 'dark' || value === 'dev' || value === 'system') {
    return value;
  }
  return DEFAULT_SETTINGS.theme;
}

export function normalizeSurfaceStyle(value: unknown): SurfaceStyle {
  if (value === 'frosted' || value === 'crystal' || value === 'solid') {
    return value;
  }
  return DEFAULT_SETTINGS.surfaceStyle ?? 'solid';
}

export function normalizeAccentColor(value: unknown): AccentColor {
  if (value === 'ocean' || value === 'emerald' || value === 'amber' || value === 'graphite') {
    return value;
  }
  return DEFAULT_SETTINGS.accentColor ?? 'ocean';
}

export function clampPetOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return PET_OPACITY_MAX;
  }
  const clamped = Math.min(PET_OPACITY_MAX, Math.max(PET_OPACITY_MIN, value));
  return Math.round(clamped * 100) / 100;
}

export const DEFAULT_SETTINGS: AppSettings = {
  minimizeToTray: true,
  showTrayStats: true,
  showDesktopPet: true,
  petSkin: 'cat',
  petLocked: false,
  petOpacity: 1,
  petSnapToEdge: true,
  autoLaunch: false,
  deleteMode: 'trash',
  theme: 'light',
  surfaceStyle: 'solid',
  accentColor: 'ocean',
  aiConfig: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    customPrompt: '',
  },
  watchConfig: {
    enabled: false,
    targetDir: '',
    strategy: 'by-type',
    dateFormat: 'YYYY-MM',
    debounceSeconds: 5,
  },
  whitelistPaths: [],
  customCleanerRules: [],
  customTerminalCommands: [],
  globalShortcutsEnabled: true,
  screenshotDir: '',
};

const VALID_TERMINAL_CATEGORIES = new Set<TerminalCommandCategory>([
  'system',
  'network',
  'dev',
  'process',
  'custom',
]);

function normalizeCustomTerminalCommands(value: unknown): TerminalCommandPreset[] {
  if (!Array.isArray(value)) return [];
  const result: TerminalCommandPreset[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<TerminalCommandPreset>;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const command = typeof raw.command === 'string' ? raw.command.trim() : '';
    if (!id || !name || !command) continue;
    const category: TerminalCommandCategory =
      raw.category && VALID_TERMINAL_CATEGORIES.has(raw.category) ? raw.category : 'custom';
    result.push({
      id,
      name,
      command,
      category,
      builtin: false,
    });
  }
  return result;
}

function normalizeSettings(parsed: Partial<AppSettings>): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    theme: normalizeTheme(parsed.theme),
    surfaceStyle: normalizeSurfaceStyle(parsed.surfaceStyle),
    accentColor: normalizeAccentColor(parsed.accentColor),
    petOpacity: clampPetOpacity(parsed.petOpacity),
    petSnapToEdge:
      typeof parsed.petSnapToEdge === 'boolean'
        ? parsed.petSnapToEdge
        : DEFAULT_SETTINGS.petSnapToEdge,
    aiConfig: {
      ...DEFAULT_SETTINGS.aiConfig,
      ...(parsed.aiConfig || {}),
    },
    watchConfig: {
      ...DEFAULT_SETTINGS.watchConfig,
      ...(parsed.watchConfig || {}),
    },
    whitelistPaths: Array.isArray(parsed.whitelistPaths) ? parsed.whitelistPaths : [],
    customCleanerRules: Array.isArray(parsed.customCleanerRules)
      ? parsed.customCleanerRules
      : [],
    customTerminalCommands: normalizeCustomTerminalCommands(parsed.customTerminalCommands),
    globalShortcutsEnabled:
      typeof parsed.globalShortcutsEnabled === 'boolean'
        ? parsed.globalShortcutsEnabled
        : DEFAULT_SETTINGS.globalShortcutsEnabled,
    screenshotDir:
      typeof parsed.screenshotDir === 'string'
        ? parsed.screenshotDir.trim()
        : DEFAULT_SETTINGS.screenshotDir,
  };
}

export class SettingsStore {
  private readonly filePath: string;

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, 'settings.json');
  }

  async load(): Promise<AppSettings> {
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return normalizeSettings(parsed);
    } catch {
      return normalizeSettings({});
    }
  }

  async save(next: AppSettings): Promise<AppSettings> {
    const normalized = normalizeSettings(next);
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.promises.writeFile(this.filePath, JSON.stringify(normalized, null, 2), 'utf-8');
    return normalized;
  }
}
