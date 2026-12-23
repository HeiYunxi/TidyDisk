import React, { useEffect, useMemo, useRef, useState } from 'react';
import { File as FileIcon, Folder } from 'lucide-react';
import type { FileCategory, FileNode } from '../types/electron';
import { FILE_CATEGORY_COLORS, formatBytes } from '../utils/format';

export interface TreemapRect<T = FileNode> {
  node: T;
  x: number;
  y: number;
  width: number;
  height: number;
  percent: number;
}

const DIRECTORY_PALETTE = [
  '#2563eb',
  '#7c3aed',
  '#0891b2',
  '#059669',
  '#d97706',
  '#e11d48',
  '#4f46e5',
  '#0d9488',
  '#ea580c',
  '#9333ea',
  '#0284c7',
  '#16a34a',
];

const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  videos: '视频',
  images: '图片',
  installers: '安装包',
  archives: '压缩包',
  documents: '文档',
  code: '代码',
  design: '设计素材',
  audio: '音频',
  other: '其他文件',
};

function worstAspectRatio(rowAreas: number[], sideLen: number): number {
  if (rowAreas.length === 0 || sideLen <= 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  let maxA = 0;
  let minA = Number.POSITIVE_INFINITY;
  for (const a of rowAreas) {
    sum += a;
    if (a > maxA) maxA = a;
    if (a < minA) minA = a;
  }
  if (sum <= 0 || minA <= 0) return Number.POSITIVE_INFINITY;
  const sideSq = sideLen * sideLen;
  const sumSq = sum * sum;
  return Math.max((sideSq * maxA) / sumSq, sumSq / (sideSq * minA));
}

/**
 * Pure Bruls-Huizing-van Wijk squarified treemap layout engine.
 * Returns non-overlapping positive rectangles filling `[0, width] x [0, height]`
 * whose areas are proportional to each item's `size`.
 */
export function computeTreemapRects<T extends { size: number }>(
  items: T[],
  width = 100,
  height = 100
): TreemapRect<T>[] {
  if (!items || items.length === 0 || width <= 0 || height <= 0) {
    return [];
  }

  const positive = items
    .filter((item) => Number.isFinite(item.size) && item.size > 0)
    .sort((a, b) => b.size - a.size);

  if (positive.length === 0) return [];

  const totalSize = positive.reduce((sum, item) => sum + item.size, 0);
  if (totalSize <= 0) return [];

  const totalArea = width * height;
  const scale = totalArea / totalSize;
  const scaledItems = positive.map((node) => ({
    node,
    area: node.size * scale,
    percent: (node.size / totalSize) * 100,
  }));

  const rects: TreemapRect<T>[] = [];
  let rx = 0;
  let ry = 0;
  let rw = width;
  let rh = height;
  let idx = 0;

  while (idx < scaledItems.length) {
    const shortSide = Math.min(rw, rh);
    if (shortSide <= 0) break;

    const row: typeof scaledItems = [scaledItems[idx]];
    const rowAreas: number[] = [scaledItems[idx].area];
    idx += 1;

    while (idx < scaledItems.length) {
      const candidate = scaledItems[idx];
      const currentWorst = worstAspectRatio(rowAreas, shortSide);
      const nextWorst = worstAspectRatio([...rowAreas, candidate.area], shortSide);
      if (nextWorst <= currentWorst) {
        row.push(candidate);
        rowAreas.push(candidate.area);
        idx += 1;
      } else {
        break;
      }
    }

    const rowAreaSum = rowAreas.reduce((s, a) => s + a, 0);
    const isLastRow = idx >= scaledItems.length;

    if (rw >= rh) {
      // Lay out vertical column on the left of remaining rect
      const colWidth = isLastRow ? rw : Math.min(rw, rowAreaSum / rh);
      let curY = ry;
      for (let i = 0; i < row.length; i++) {
        const isLastInRow = i === row.length - 1;
        const itemHeight = isLastInRow
          ? Math.max(0, ry + rh - curY)
          : Math.min(ry + rh - curY, row[i].area / colWidth);
        if (colWidth > 0 && itemHeight > 0) {
          rects.push({
            node: row[i].node,
            x: rx,
            y: curY,
            width: colWidth,
            height: itemHeight,
            percent: row[i].percent,
          });
        }
        curY += itemHeight;
      }
      rx += colWidth;
      rw = Math.max(0, rw - colWidth);
    } else {
      // Lay out horizontal row on the top of remaining rect
      const rowHeight = isLastRow ? rh : Math.min(rh, rowAreaSum / rw);
      let curX = rx;
      for (let i = 0; i < row.length; i++) {
        const isLastInRow = i === row.length - 1;
        const itemWidth = isLastInRow
          ? Math.max(0, rx + rw - curX)
          : Math.min(rx + rw - curX, row[i].area / rowHeight);
        if (itemWidth > 0 && rowHeight > 0) {
          rects.push({
            node: row[i].node,
            x: curX,
            y: ry,
            width: itemWidth,
            height: rowHeight,
            percent: row[i].percent,
          });
        }
        curX += itemWidth;
      }
      ry += rowHeight;
      rh = Math.max(0, rh - rowHeight);
    }
  }

  return rects;
}

interface DisplayTileNode extends FileNode {
  syntheticOthers?: boolean;
}

interface DiskTreemapProps {
  root: FileNode;
  onDrillInto: (node: FileNode) => void;
  onPreviewFile: (node: FileNode) => void;
}

const MAX_DIRECT_TILES = 80;

export const DiskTreemap: React.FC<DiskTreemapProps> = ({
  root,
  onDrillInto,
  onPreviewFile,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: 900,
    height: 440,
  });
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);

  useEffect(() => {
    setHoveredPath(null);
  }, [root.path]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const displayNodes = useMemo<DisplayTileNode[]>(() => {
    const positiveChildren = (root.children || [])
      .filter((c) => c.size > 0)
      .sort((a, b) => b.size - a.size);

    if (positiveChildren.length <= MAX_DIRECT_TILES) {
      return positiveChildren;
    }

    const head = positiveChildren.slice(0, MAX_DIRECT_TILES - 1);
    const tail = positiveChildren.slice(MAX_DIRECT_TILES - 1);
    const tailSize = tail.reduce((sum, n) => sum + n.size, 0);
    const tailItems = tail.reduce((sum, n) => sum + (n.isDirectory ? n.itemCount : 1), 0);

    return [
      ...head,
      {
        name: `其余 ${tail.length} 个较小项`,
        path: `${root.path}#__others__`,
        size: tailSize,
        isDirectory: false,
        extension: '',
        category: 'other',
        modifiedAt: root.modifiedAt,
        itemCount: tailItems,
        syntheticOthers: true,
      },
    ];
  }, [root]);

  const rects = useMemo(
    () => computeTreemapRects(displayNodes, boxSize.width, boxSize.height),
    [displayNodes, boxSize.width, boxSize.height]
  );

  // Assign vibrant distinct hues for directories in order of size
  const dirColorMap = useMemo(() => {
    const map = new Map<string, string>();
    let dirIdx = 0;
    for (const r of rects) {
      if (r.node.isDirectory) {
        map.set(r.node.path, DIRECTORY_PALETTE[dirIdx % DIRECTORY_PALETTE.length]);
        dirIdx += 1;
      }
    }
    return map;
  }, [rects]);

  const hoveredRect = useMemo(
    () => rects.find((r) => r.node.path === hoveredPath) || null,
    [rects, hoveredPath]
  );

  const hoveredNode = hoveredRect?.node || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {/* Crisp Top Hover / Active Folder Info Bar */}
      <div
        className="row-between"
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--border)',
          background: 'var(--bg-card)',
          minHeight: 54,
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        {hoveredNode && hoveredRect ? (
          <>
            <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 7,
                  background: hoveredNode.isDirectory
                    ? dirColorMap.get(hoveredNode.path) || 'var(--accent)'
                    : FILE_CATEGORY_COLORS[hoveredNode.category],
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {hoveredNode.isDirectory ? <Folder size={15} /> : <FileIcon size={15} />}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row" style={{ gap: 8 }}>
                  <strong className="truncate" style={{ fontSize: 13.5 }}>
                    {hoveredNode.name}
                  </strong>
                  <span className="badge badge-neutral">
                    {hoveredNode.syntheticOthers
                      ? `汇总 ${hoveredNode.itemCount} 项`
                      : hoveredNode.isDirectory
                      ? `文件夹 · ${hoveredNode.itemCount} 项`
                      : `${FILE_CATEGORY_LABELS[hoveredNode.category]}${
                          hoveredNode.extension ? ` (${hoveredNode.extension})` : ''
                        }`}
                  </span>
                </div>
                <div className="mono muted truncate" style={{ fontSize: 11.5 }} title={hoveredNode.path}>
                  {hoveredNode.syntheticOthers ? root.path : hoveredNode.path}
                </div>
              </div>
            </div>
            <div className="row" style={{ gap: 12, flexShrink: 0 }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {formatBytes(hoveredNode.size, 2)}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  占当前目录 {hoveredRect.percent.toFixed(1)}%
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
              <Folder size={17} color="var(--accent)" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650, fontSize: 13.5 }} className="truncate">
                  {root.name}{' '}
                  <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>
                    · 共 {(root.children || []).length} 个子项
                  </span>
                </div>
                <div className="mono muted truncate" style={{ fontSize: 11.5 }}>
                  {root.path}
                </div>
              </div>
            </div>
            <div className="muted" style={{ fontSize: 12, flexShrink: 0 }}>
              悬停查看详情 · 点击文件夹钻取 · 点击文件快速预览
            </div>
          </>
        )}
      </div>

      {/* Squarified Treemap Stage */}
      {rects.length === 0 ? (
        <div className="empty-state" style={{ padding: '48px 20px' }}>
          <div>当前目录下没有可展示的非空文件或子目录</div>
        </div>
      ) : (
        <div
          ref={containerRef}
          style={{
            position: 'relative',
            width: '100%',
            height: 440,
            background: 'var(--bg-subtle)',
            overflow: 'hidden',
            userSelect: 'none',
          }}
          onMouseLeave={() => setHoveredPath(null)}
        >
          {rects.map((rect) => {
            const { node } = rect;
            const isHovered = hoveredPath === node.path;
            const bgColor = node.syntheticOthers
              ? '#64748b'
              : node.isDirectory
              ? dirColorMap.get(node.path) || '#2563eb'
              : FILE_CATEGORY_COLORS[node.category];

            const showBoth = rect.width >= 72 && rect.height >= 42;
            const showNameOnly = !showBoth && rect.width >= 46 && rect.height >= 24;
            const interactive = !node.syntheticOthers;

            return (
              <div
                key={node.path}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                onMouseEnter={() => setHoveredPath(node.path)}
                onClick={() => {
                  if (!interactive) return;
                  if (node.isDirectory) {
                    onDrillInto(node);
                  } else {
                    onPreviewFile(node);
                  }
                }}
                onKeyDown={(e) => {
                  if (!interactive) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (node.isDirectory) onDrillInto(node);
                    else onPreviewFile(node);
                  }
                }}
                style={{
                  position: 'absolute',
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  padding: '5px 7px',
                  boxSizing: 'border-box',
                  background: node.isDirectory
                    ? `linear-gradient(145deg, ${bgColor} 0%, ${bgColor}dd 100%)`
                    : bgColor,
                  border: isHovered
                    ? '2px solid #ffffff'
                    : '1.5px solid var(--bg-card)',
                  borderRadius: 5,
                  color: '#ffffff',
                  cursor: interactive ? 'pointer' : 'default',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'filter 0.12s ease, transform 0.12s ease',
                  filter: isHovered ? 'brightness(1.1)' : 'none',
                  zIndex: isHovered ? 3 : 1,
                  boxShadow: isHovered ? '0 4px 14px rgba(15, 23, 42, 0.28)' : 'none',
                }}
              >
                {(showBoth || showNameOnly) && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      minWidth: 0,
                      textShadow: '0 1px 2px rgba(15, 23, 42, 0.45)',
                    }}
                  >
                    {node.isDirectory && rect.width >= 82 && (
                      <Folder size={12} style={{ flexShrink: 0, opacity: 0.92 }} />
                    )}
                    <span
                      className="truncate"
                      style={{
                        fontSize: rect.width >= 140 && rect.height >= 64 ? 13 : 11.5,
                        fontWeight: node.isDirectory ? 700 : 600,
                        lineHeight: 1.25,
                      }}
                    >
                      {node.name}
                    </span>
                  </div>
                )}

                {showBoth && (
                  <div
                    className="row-between"
                    style={{
                      gap: 4,
                      fontSize: 11,
                      opacity: 0.92,
                      textShadow: '0 1px 2px rgba(15, 23, 42, 0.45)',
                    }}
                  >
                    <span className="truncate">{formatBytes(node.size)}</span>
                    {rect.width >= 115 && (
                      <span style={{ flexShrink: 0 }}>{rect.percent.toFixed(1)}%</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Subtle Footer Hint */}
      <div
        className="row-between"
        style={{
          padding: '8px 16px',
          borderTop: '1px solid var(--border)',
          background: 'var(--bg-subtle)',
          fontSize: 11.5,
        }}
      >
        <div className="row" style={{ gap: 14 }}>
          <span className="row" style={{ gap: 5 }}>
            <Folder size={12} color="var(--accent)" />
            <span className="muted">目录块采用高对比色区隔，点击即可下钻</span>
          </span>
          <span className="row" style={{ gap: 5 }}>
            <FileIcon size={12} color="#ec4899" />
            <span className="muted">文件块按类型着色，点击打开预览</span>
          </span>
        </div>
        <span className="muted">当前展示 {rects.length} 个区块</span>
      </div>
    </div>
  );
};
