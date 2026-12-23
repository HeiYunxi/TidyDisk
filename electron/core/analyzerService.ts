import fs from 'fs';
import path from 'path';
import { AnalysisResult, CategoryStat, FileCategory, FileNode } from './types';

export const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  images: '图片',
  videos: '视频',
  audio: '音频',
  documents: '文档',
  archives: '压缩包',
  installers: '安装包/镜像',
  code: '代码与配置',
  design: '设计素材',
  other: '其他文件',
};

const EXT_CATEGORY_MAP: Record<string, FileCategory> = {
  // Images
  '.jpg': 'images', '.jpeg': 'images', '.png': 'images', '.gif': 'images',
  '.webp': 'images', '.heic': 'images', '.heif': 'images', '.bmp': 'images',
  '.tiff': 'images', '.ico': 'images', '.svg': 'images', '.raw': 'images',
  // Videos
  '.mp4': 'videos', '.mov': 'videos', '.mkv': 'videos', '.avi': 'videos',
  '.webm': 'videos', '.flv': 'videos', '.wmv': 'videos', '.m4v': 'videos',
  // Audio
  '.mp3': 'audio', '.wav': 'audio', '.flac': 'audio', '.aac': 'audio',
  '.ogg': 'audio', '.m4a': 'audio', '.wma': 'audio', '.aiff': 'audio',
  // Documents
  '.pdf': 'documents', '.doc': 'documents', '.docx': 'documents', '.xls': 'documents',
  '.xlsx': 'documents', '.ppt': 'documents', '.pptx': 'documents', '.txt': 'documents',
  '.md': 'documents', '.csv': 'documents', '.rtf': 'documents', '.pages': 'documents',
  '.numbers': 'documents', '.key': 'documents', '.epub': 'documents',
  // Archives
  '.zip': 'archives', '.rar': 'archives', '.7z': 'archives', '.tar': 'archives',
  '.gz': 'archives', '.bz2': 'archives', '.xz': 'archives', '.tgz': 'archives',
  // Installers & Disk Images
  '.dmg': 'installers', '.pkg': 'installers', '.exe': 'installers', '.msi': 'installers',
  '.iso': 'installers', '.deb': 'installers', '.rpm': 'installers', '.apk': 'installers',
  '.appimage': 'installers', '.ipa': 'installers',
  // Code & Config
  '.ts': 'code', '.tsx': 'code', '.js': 'code', '.jsx': 'code', '.py': 'code',
  '.rs': 'code', '.go': 'code', '.java': 'code', '.c': 'code', '.cpp': 'code',
  '.h': 'code', '.swift': 'code', '.kt': 'code', '.rb': 'code', '.php': 'code',
  '.html': 'code', '.css': 'code', '.scss': 'code', '.json': 'code', '.yaml': 'code',
  '.yml': 'code', '.toml': 'code', '.xml': 'code', '.sql': 'code', '.sh': 'code',
  // Design
  '.psd': 'design', '.ai': 'design', '.fig': 'design', '.sketch': 'design',
  '.xd': 'design', '.blend': 'design', '.c4d': 'design', '.prproj': 'design',
  '.aep': 'design',
};

export function classifyExtension(fileName: string): FileCategory {
  const ext = path.extname(fileName).toLowerCase();
  return EXT_CATEGORY_MAP[ext] || 'other';
}

interface AnalyzerContext {
  totalFiles: number;
  totalFolders: number;
  maxFiles: number;
  truncated: boolean;
  topLargeFiles: FileNode[];
  categoryBuckets: Record<FileCategory, { size: number; count: number }>;
}

const MAX_TREE_DEPTH = 4;
const MAX_CHILDREN_PER_NODE = 60;
const TOP_LARGE_FILES_LIMIT = 50;

function insertLargeFile(list: FileNode[], node: FileNode): void {
  if (list.length < TOP_LARGE_FILES_LIMIT) {
    list.push(node);
    if (list.length === TOP_LARGE_FILES_LIMIT) {
      list.sort((a, b) => b.size - a.size);
    }
    return;
  }
  if (node.size <= list[list.length - 1].size) return;
  list[list.length - 1] = node;
  list.sort((a, b) => b.size - a.size);
}

async function scanNode(
  targetPath: string,
  depth: number,
  ctx: AnalyzerContext
): Promise<FileNode | null> {
  if (ctx.totalFiles >= ctx.maxFiles) {
    ctx.truncated = true;
    return null;
  }

  let st: fs.Stats;
  try {
    st = await fs.promises.lstat(targetPath);
  } catch {
    return null;
  }

  if (st.isSymbolicLink()) return null;

  const name = path.basename(targetPath) || targetPath;

  if (!st.isDirectory()) {
    const ext = path.extname(name).toLowerCase();
    const category = classifyExtension(name);
    ctx.totalFiles += 1;
    ctx.categoryBuckets[category].size += st.size;
    ctx.categoryBuckets[category].count += 1;

    const fileNode: FileNode = {
      name,
      path: targetPath,
      size: st.size,
      isDirectory: false,
      extension: ext,
      category,
      modifiedAt: st.mtimeMs,
      itemCount: 1,
    };

    insertLargeFile(ctx.topLargeFiles, fileNode);
    return fileNode;
  }

  ctx.totalFolders += 1;
  let dirents: fs.Dirent[];
  try {
    dirents = await fs.promises.readdir(targetPath, { withFileTypes: true });
  } catch {
    return {
      name,
      path: targetPath,
      size: 0,
      isDirectory: true,
      extension: '',
      category: 'other',
      modifiedAt: st.mtimeMs,
      itemCount: 0,
      children: [],
    };
  }

  let totalSize = 0;
  let itemCount = 0;
  const children: FileNode[] = [];

  const batchSize = 20;
  for (let i = 0; i < dirents.length; i += batchSize) {
    if (ctx.totalFiles >= ctx.maxFiles) {
      ctx.truncated = true;
      break;
    }
    const batch = dirents.slice(i, i + batchSize);
    const scanned = await Promise.all(
      batch.map((d) => {
        if (d.isSymbolicLink()) return Promise.resolve(null);
        return scanNode(path.join(targetPath, d.name), depth + 1, ctx);
      })
    );

    for (const child of scanned) {
      if (!child) continue;
      totalSize += child.size;
      itemCount += child.itemCount;
      if (depth < MAX_TREE_DEPTH) {
        children.push(child);
      }
    }
  }

  children.sort((a, b) => b.size - a.size);

  return {
    name,
    path: targetPath,
    size: totalSize,
    isDirectory: true,
    extension: '',
    category: 'other',
    modifiedAt: st.mtimeMs,
    itemCount,
    children: depth < MAX_TREE_DEPTH ? children.slice(0, MAX_CHILDREN_PER_NODE) : undefined,
  };
}

export async function analyzeDirectory(
  rootPath: string,
  maxFiles = 120000
): Promise<AnalysisResult> {
  const start = Date.now();
  const resolved = path.resolve(rootPath);

  const categoryBuckets: Record<FileCategory, { size: number; count: number }> = {
    images: { size: 0, count: 0 },
    videos: { size: 0, count: 0 },
    audio: { size: 0, count: 0 },
    documents: { size: 0, count: 0 },
    archives: { size: 0, count: 0 },
    installers: { size: 0, count: 0 },
    code: { size: 0, count: 0 },
    design: { size: 0, count: 0 },
    other: { size: 0, count: 0 },
  };

  const ctx: AnalyzerContext = {
    totalFiles: 0,
    totalFolders: 0,
    maxFiles,
    truncated: false,
    topLargeFiles: [],
    categoryBuckets,
  };

  const tree = (await scanNode(resolved, 0, ctx)) || {
    name: path.basename(resolved) || resolved,
    path: resolved,
    size: 0,
    isDirectory: true,
    extension: '',
    category: 'other',
    modifiedAt: Date.now(),
    itemCount: 0,
    children: [],
  };

  ctx.topLargeFiles.sort((a, b) => b.size - a.size);

  const totalSize = tree.size;
  const categories: CategoryStat[] = (Object.keys(categoryBuckets) as FileCategory[])
    .map((category) => {
      const bucket = categoryBuckets[category];
      return {
        category,
        label: FILE_CATEGORY_LABELS[category],
        size: bucket.size,
        count: bucket.count,
        percent: totalSize > 0 ? Number(((bucket.size / totalSize) * 100).toFixed(1)) : 0,
      };
    })
    .filter((c) => c.count > 0)
    .sort((a, b) => b.size - a.size);

  return {
    rootPath: resolved,
    totalSize,
    totalFiles: ctx.totalFiles,
    totalFolders: Math.max(0, ctx.totalFolders - 1),
    tree,
    topLargeFiles: ctx.topLargeFiles,
    categories,
    durationMs: Date.now() - start,
    truncated: ctx.truncated,
  };
}
