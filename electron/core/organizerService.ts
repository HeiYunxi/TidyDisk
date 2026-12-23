import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  AIProviderConfig,
  OrganizeApplyResult,
  OrganizeHistoryBatch,
  OrganizeMoveItem,
  OrganizePlan,
  OrganizeRuleConfig,
  OrganizeUndoResult,
} from './types';
import { classifyExtension, FILE_CATEGORY_LABELS } from './analyzerService';
import { isProtectedPath } from './platform';

const ACTIVE_DOWNLOAD_EXTENSIONS = new Set([
  '.crdownload',
  '.part',
  '.download',
  '.tmp',
  '.opdownload',
  '.aria2',
]);

function formatDateFolder(mtimeMs: number, format: 'YYYY' | 'YYYY-MM'): string {
  const date = new Date(mtimeMs);
  const year = String(date.getFullYear());
  if (format === 'YYYY') return year;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function sanitizeRelativeSegment(segment: string): string {
  // Strip path traversal, drive letters, and illegal filesystem chars
  const cleaned = segment
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.replace(/[<>:"|?*\x00-\x1F]/g, '').trim())
    .filter((part) => part && part !== '.' && part !== '..')
    .join(path.sep);
  return cleaned || '其他文件';
}

function sanitizeFileName(name: string, fallback: string): string {
  const base = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim();
  return base || fallback;
}

/**
 * Resolves destination path without ever overwriting an existing file or planned target.
 */
function resolveNonConflictingPath(
  desiredPath: string,
  reservedTargets: Set<string>
): { finalPath: string; conflictResolved: boolean } {
  const ext = path.extname(desiredPath);
  const dir = path.dirname(desiredPath);
  const stem = path.basename(desiredPath, ext);

  let candidate = desiredPath;
  let counter = 1;
  let conflictResolved = false;

  while (reservedTargets.has(candidate.toLowerCase()) || fs.existsSync(candidate)) {
    conflictResolved = true;
    candidate = path.join(dir, `${stem} (${counter})${ext}`);
    counter += 1;
  }

  reservedTargets.add(candidate.toLowerCase());
  return { finalPath: candidate, conflictResolved };
}

interface AISuggestion {
  fileName: string;
  folder: string;
  newName?: string;
  reason?: string;
}

/**
 * Calls an OpenAI-compatible Chat Completions endpoint (OpenAI, DeepSeek, Ollama, Gemini, etc.)
 * using ONLY file metadata (name, extension, size, modified date) — never uploading file contents.
 */
async function requestAISmartSuggestions(
  files: Array<{ name: string; ext: string; size: number; modifiedDate: string }>,
  aiConfig: AIProviderConfig
): Promise<Map<string, AISuggestion>> {
  const baseUrl = aiConfig.baseUrl.replace(/\/+$/, '');
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const systemPrompt = [
    '你是专业的文件整理助手。根据提供的文件名和元数据，为每个文件推荐清晰的中文分类文件夹名称（1~2级相对路径，例如 "工作文档/合同" 或 "图片/截图"），可选地给出更规范的文件名（必须保留原扩展名）。',
    '严格输出 JSON 数组，格式为：[{"fileName":"原文件名","folder":"分类文件夹","newName":"新文件名或保持原样","reason":"简短理由"}]。不要输出除 JSON 外的任何内容。',
    aiConfig.customPrompt ? `用户附加偏好：${aiConfig.customPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (aiConfig.apiKey?.trim()) {
    headers['Authorization'] = `Bearer ${aiConfig.apiKey.trim()}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: aiConfig.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(files) },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`AI 接口返回 HTTP ${response.status}: ${errText.slice(0, 160)}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content || '';
    const jsonMatch = content.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error('AI 返回内容未包含合法 JSON 数组');
    }

    const parsed = JSON.parse(jsonMatch[0]) as AISuggestion[];
    const map = new Map<string, AISuggestion>();
    for (const item of parsed) {
      if (item && typeof item.fileName === 'string' && typeof item.folder === 'string') {
        map.set(item.fileName, item);
      }
    }
    return map;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Creates a non-destructive Dry-Run plan showing exact source -> target paths.
 */
export async function createOrganizePlan(config: OrganizeRuleConfig): Promise<OrganizePlan> {
  const targetDir = path.resolve(config.targetDir);
  const dirents = await fs.promises.readdir(targetDir, { withFileTypes: true });

  const candidates: Array<{
    fullPath: string;
    name: string;
    ext: string;
    size: number;
    mtimeMs: number;
  }> = [];

  let skippedCount = 0;

  for (const dirent of dirents) {
    if (dirent.isSymbolicLink() || dirent.isDirectory()) {
      continue;
    }

    if (config.ignoreHidden && dirent.name.startsWith('.')) {
      skippedCount += 1;
      continue;
    }

    const ext = path.extname(dirent.name).toLowerCase();
    if (config.skipActiveDownloads && ACTIVE_DOWNLOAD_EXTENSIONS.has(ext)) {
      skippedCount += 1;
      continue;
    }

    const fullPath = path.join(targetDir, dirent.name);
    if (isProtectedPath(fullPath)) {
      skippedCount += 1;
      continue;
    }

    try {
      const st = await fs.promises.lstat(fullPath);
      candidates.push({
        fullPath,
        name: dirent.name,
        ext,
        size: st.size,
        mtimeMs: st.mtimeMs,
      });
    } catch {
      skippedCount += 1;
    }
  }

  let aiSuggestions = new Map<string, AISuggestion>();
  let usedAI = false;
  let aiNote: string | undefined;

  if (config.strategy === 'ai-smart') {
    if (config.aiConfig?.enabled && config.aiConfig.baseUrl && config.aiConfig.model) {
      try {
        const metaPayload = candidates.slice(0, 80).map((f) => ({
          name: f.name,
          ext: f.ext,
          size: f.size,
          modifiedDate: new Date(f.mtimeMs).toISOString().slice(0, 10),
        }));
        aiSuggestions = await requestAISmartSuggestions(metaPayload, config.aiConfig);
        usedAI = true;
        if (candidates.length > 80) {
          aiNote = `已对前 80 个文件使用 AI 智能分类，其余 ${candidates.length - 80} 个文件自动回退本地规则。`;
        }
      } catch (err) {
        aiNote = `AI 接口调用失败（${err instanceof Error ? err.message : String(err)}），已自动回退至本地规则引擎。`;
      }
    } else {
      aiNote = '尚未启用或配置 AI 模型接口，已自动回退至本地按类型规则预览。';
    }
  }

  const customMap = new Map<string, string>();
  if (config.customMappings) {
    for (const [k, v] of Object.entries(config.customMappings)) {
      const normExt = k.startsWith('.') ? k.toLowerCase() : `.${k.toLowerCase()}`;
      if (v.trim()) customMap.set(normExt, sanitizeRelativeSegment(v));
    }
  }

  const moves: OrganizeMoveItem[] = [];
  const categorySummary: Record<string, number> = {};
  const reservedTargets = new Set<string>();

  for (const file of candidates) {
    let categoryFolder: string;
    let newFileName = file.name;
    let reason: string;

    const aiSuggestion = aiSuggestions.get(file.name);
    if (usedAI && aiSuggestion) {
      categoryFolder = sanitizeRelativeSegment(aiSuggestion.folder);
      if (aiSuggestion.newName) {
        const candidateName = sanitizeFileName(aiSuggestion.newName, file.name);
        // Ensure original extension is preserved
        newFileName =
          file.ext && !candidateName.toLowerCase().endsWith(file.ext)
            ? `${candidateName}${file.ext}`
            : candidateName;
      }
      reason = aiSuggestion.reason || 'AI 语义智能归类';
    } else if (customMap.has(file.ext)) {
      categoryFolder = customMap.get(file.ext)!;
      reason = `命中自定义扩展名规则 (${file.ext})`;
    } else {
      const typeLabel = FILE_CATEGORY_LABELS[classifyExtension(file.name)];
      const dateLabel = formatDateFolder(file.mtimeMs, config.dateFormat || 'YYYY-MM');

      if (config.strategy === 'by-date') {
        categoryFolder = dateLabel;
        reason = `按修改时间归档 (${dateLabel})`;
      } else if (config.strategy === 'by-type-date') {
        categoryFolder = path.join(typeLabel, dateLabel);
        reason = `按类型 + 时间归档 (${typeLabel}/${dateLabel})`;
      } else {
        categoryFolder = typeLabel;
        reason = `按文件类型归类 (${typeLabel})`;
      }
    }

    const desiredTarget = path.join(targetDir, categoryFolder, newFileName);
    // Strict containment check so target never escapes targetDir
    const relCheck = path.relative(targetDir, desiredTarget);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      skippedCount += 1;
      continue;
    }

    if (path.resolve(desiredTarget) === path.resolve(file.fullPath)) {
      skippedCount += 1;
      continue;
    }

    const { finalPath, conflictResolved } = resolveNonConflictingPath(
      desiredTarget,
      reservedTargets
    );

    moves.push({
      id: crypto.randomUUID(),
      sourcePath: file.fullPath,
      targetPath: finalPath,
      fileName: file.name,
      newFileName: path.basename(finalPath),
      categoryFolder,
      size: file.size,
      reason,
      conflictResolved,
    });

    categorySummary[categoryFolder] = (categorySummary[categoryFolder] || 0) + 1;
  }

  return {
    planId: crypto.randomUUID(),
    targetDir,
    strategy: config.strategy,
    moves,
    skippedCount,
    categorySummary,
    usedAI,
    aiNote,
    createdAt: Date.now(),
  };
}

async function moveFileSafe(from: string, to: string): Promise<void> {
  try {
    await fs.promises.rename(from, to);
  } catch (err: unknown) {
    // Handle cross-device link error (EXDEV)
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'EXDEV') {
      await fs.promises.copyFile(from, to);
      await fs.promises.unlink(from);
    } else {
      throw err;
    }
  }
}

export class OrganizeHistoryStore {
  private readonly historyFilePath: string;

  constructor(storageDir: string) {
    this.historyFilePath = path.join(storageDir, 'organize-history.json');
  }

  async load(): Promise<OrganizeHistoryBatch[]> {
    try {
      const raw = await fs.promises.readFile(this.historyFilePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async save(batches: OrganizeHistoryBatch[]): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.historyFilePath), { recursive: true });
    // Keep latest 50 batches
    await fs.promises.writeFile(
      this.historyFilePath,
      JSON.stringify(batches.slice(0, 50), null, 2),
      'utf-8'
    );
  }

  async append(batch: OrganizeHistoryBatch): Promise<void> {
    const existing = await this.load();
    existing.unshift(batch);
    await this.save(existing);
  }

  async markUndone(batchId: string): Promise<void> {
    const existing = await this.load();
    const updated = existing.map((b) =>
      b.batchId === batchId ? { ...b, undone: true } : b
    );
    await this.save(updated);
  }
}

/**
 * Executes a Dry-Run plan and persists a transactional history batch for One-Click Undo.
 */
export async function applyOrganizePlan(
  plan: OrganizePlan,
  selectedIds: string[] | null,
  historyStore: OrganizeHistoryStore
): Promise<OrganizeApplyResult> {
  const batchId = crypto.randomUUID();
  const idFilter = selectedIds ? new Set(selectedIds) : null;
  const movesToRun = idFilter ? plan.moves.filter((m) => idFilter.has(m.id)) : plan.moves;

  const createdDirsSet = new Set<string>();
  const completedMoves: Array<{ from: string; to: string; size: number }> = [];
  const failed: Array<{ from: string; to: string; error: string }> = [];

  for (const item of movesToRun) {
    try {
      const destDir = path.dirname(item.targetPath);
      // Track directories that didn't exist before so Undo can clean them up cleanly
      let cur = destDir;
      const toCreate: string[] = [];
      while (cur.startsWith(plan.targetDir) && cur !== plan.targetDir && !fs.existsSync(cur)) {
        toCreate.push(cur);
        cur = path.dirname(cur);
      }
      if (toCreate.length > 0) {
        await fs.promises.mkdir(destDir, { recursive: true });
        for (const d of toCreate) createdDirsSet.add(d);
      }

      // Re-verify non-conflict right before move
      let finalTarget = item.targetPath;
      if (fs.existsSync(finalTarget)) {
        finalTarget = resolveNonConflictingPath(finalTarget, new Set()).finalPath;
      }

      await moveFileSafe(item.sourcePath, finalTarget);
      completedMoves.push({
        from: item.sourcePath,
        to: finalTarget,
        size: item.size,
      });
    } catch (err) {
      failed.push({
        from: item.sourcePath,
        to: item.targetPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (completedMoves.length > 0) {
    await historyStore.append({
      batchId,
      targetDir: plan.targetDir,
      strategy: plan.strategy,
      timestamp: Date.now(),
      undone: false,
      moves: completedMoves,
      createdDirs: Array.from(createdDirsSet),
    });
  }

  return {
    batchId,
    movedCount: completedMoves.length,
    failed,
  };
}

/**
 * Reverses a previous organize batch: moves files back and removes newly created empty dirs.
 */
export async function undoOrganizeBatch(
  batchId: string,
  historyStore: OrganizeHistoryStore
): Promise<OrganizeUndoResult> {
  const batches = await historyStore.load();
  const batch = batches.find((b) => b.batchId === batchId);
  if (!batch) {
    throw new Error('未找到对应的整理历史记录');
  }
  if (batch.undone) {
    throw new Error('该次整理已经撤销过了');
  }

  let restoredCount = 0;
  const failed: Array<{ from: string; to: string; error: string }> = [];

  for (let i = batch.moves.length - 1; i >= 0; i--) {
    const move = batch.moves[i];
    try {
      if (!fs.existsSync(move.to)) {
        failed.push({ from: move.to, to: move.from, error: '目标文件已不存在或被手动移动' });
        continue;
      }
      await fs.promises.mkdir(path.dirname(move.from), { recursive: true });
      const finalOrigin = fs.existsSync(move.from)
        ? resolveNonConflictingPath(move.from, new Set()).finalPath
        : move.from;
      await moveFileSafe(move.to, finalOrigin);
      restoredCount += 1;
    } catch (err) {
      failed.push({
        from: move.to,
        to: move.from,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Remove newly created folders deepest-first if they are now empty
  const sortedDirs = [...batch.createdDirs].sort((a, b) => b.length - a.length);
  let removedEmptyDirs = 0;
  for (const dir of sortedDirs) {
    try {
      const remaining = await fs.promises.readdir(dir);
      if (remaining.length === 0) {
        await fs.promises.rmdir(dir);
        removedEmptyDirs += 1;
      }
    } catch {
      // Ignore non-empty or already removed
    }
  }

  await historyStore.markUndone(batchId);

  return {
    batchId,
    restoredCount,
    removedEmptyDirs,
    failed,
  };
}
