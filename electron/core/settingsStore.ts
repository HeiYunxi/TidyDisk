import fs from 'fs';
import path from 'path';
import { AppSettings } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  minimizeToTray: true,
  showTrayStats: true,
  showDesktopPet: true,
  petSkin: 'cat',
  petLocked: false,
  autoLaunch: false,
  deleteMode: 'trash',
  theme: 'light',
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
};

export class SettingsStore {
  private readonly filePath: string;

  constructor(storageDir: string) {
    this.filePath = path.join(storageDir, 'settings.json');
  }

  async load(): Promise<AppSettings> {
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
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
      };
    } catch {
      return {
        ...DEFAULT_SETTINGS,
        aiConfig: { ...DEFAULT_SETTINGS.aiConfig },
        watchConfig: { ...DEFAULT_SETTINGS.watchConfig },
        whitelistPaths: [],
        customCleanerRules: [],
      };
    }
  }

  async save(next: AppSettings): Promise<AppSettings> {
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.promises.writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  }
}
