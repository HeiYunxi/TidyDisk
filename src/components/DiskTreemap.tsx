import React, { useEffect, useMemo, useRef, useState } from 'react';
import { File as FileIcon, Folder, MousePointerClick } from 'lucide-react';
import type { FileCategory, FileNode } from '../types/electron';
import { formatBytes } from '../utils/format';

export interface TreemapRect<T = FileNode> {
  node: T;
  x: number;
  y: number;
  width: number;
  height: number;
  percent: number;
}

/** Curated studio palette: harmonious hues with high contrast for white labels */
const STUDIO_DIRECTORY_PALETTE: Array<{ top: string; bottom: string; solid: string }> = [
  { top: '#0284c7', bottom: '#0369a1', solid: '#0284c7' }, // Ocean Blue
  { top: '#0891b2', bottom: '#0e7490', solid: '#0891b2' }, // Glacial Cyan
  { top: '#0d9488', bottom: '#0f766e', solid: '#0d9488' }, // Teal
  { top: '#059669', bottom: '#047857', solid: '#059669' }, // Emerald
  { top: '#2563eb', bottom: '#1d4ed8', solid: '#2563eb' }, // Cobalt Blue
  { top: '#d97706', bottom: '#b45309', solid: '#d97706' }, // Warm Amber
  { top: '#ea580c', bottom: '#c2410c', solid: '#ea580c' }, // Burnt Orange
  { top: '#e11d48', bottom: '#be123c', solid: '#e11d48' }, // Coral Rose
  { top: '#475569', bottom: '#334155', solid: '#475569' }, // Slate
  { top: '#0ea5e9', bottom: '#0284c7', solid: '#0ea5e9' }, // Sky Blue
  { top: '#16a34a', bottom: '#15803d', solid: '#16a34a' }, // Forest Green
  { top: '#ca8a04', bottom: '#a16207', solid: '#ca8a04' }, // Ochre Gold
];

const STUDIO_FILE_CATEGORY_COLORS: Record<FileCategory, string> = {
  videos: '#0284c7',
  images: '#db2777',
  installers: '#d97706',
  archives: '#0891b2',
  documents: '#2563eb',
  code: '#059669',
  design: '#e11d48',
  audio: '#0d9488',
  other: '#475569',
};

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
    height: 452,
  });
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setHoveredPath(null);
    setPointerPos(null);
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

  // Assign harmonious curated hues for directories in order of size
  const dirColorMap = useMemo(() => {
    const map = new Map<string, (typeof STUDIO_DIRECTORY_PALETTE)[number]>();
    let dirIdx = 0;
    for (const r of rects) {
      if (r.node.isDirectory) {
        map.set(
          r.node.path,
          STUDIO_DIRECTORY_PALETTE[dirIdx % STUDIO_DIRECTORY_PALETTE.length]
        );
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

  // Compute safe floating tooltip coordinates inside the treemap canvas
  const tooltipPos = useMemo(() => {
    if (!pointerPos || !hoveredNode) return null;
    const tipWidth = 250;
    const tipHeight = 84;
    const offset = 14;
    const x =
      pointerPos.x + offset + tipWidth > boxSize.width
        ? Math.max(8, pointerPos.x - tipWidth - offset)
        : pointerPos.x + offset;
    const y =
      pointerPos.y + offset + tipHeight > boxSize.height
        ? Math.max(8, pointerPos.y - tipHeight - offset)
        : pointerPos.y + offset;
    return { x, y };
  }, [pointerPos, hoveredNode, boxSize.width, boxSize.height]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {/* Crisp Top Active / Hovered Inspector Bar */}
      <div
        className="row-between"
        style={{
          padding: '12px 18px',
          borderBottom: '1px solid var(--border)',
          background: 'var(--bg-card)',
          minHeight: 58,
          gap: 14,
          flexWrap: 'wrap',
        }}
      >
        {hoveredNode && hoveredRect ? (
          <>
            <div className="row" style={{ gap: 11, minWidth: 0, flex: 1 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  background: hoveredNode.isDirectory
                    ? dirColorMap.get(hoveredNode.path)?.solid || 'var(--accent)'
                    : STUDIO_FILE_CATEGORY_COLORS[hoveredNode.category],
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
                  <strong className="truncate" style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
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
            <div
              className="row"
              style={{ gap: 12, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
            >
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--text-primary)' }}>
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
            <div className="row" style={{ gap: 11, minWidth: 0, flex: 1 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Folder size={16} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650, fontSize: 13.5 }} className="truncate">
                  {root.name}{' '}
                  <span
                    className="muted"
                    style={{ fontWeight: 400, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                  >
                    · 共 {(root.children || []).length} 个子项
                  </span>
                </div>
                <div className="mono muted truncate" style={{ fontSize: 11.5 }}>
                  {root.path}
                </div>
              </div>
            </div>
            <div className="row muted" style={{ fontSize: 12, flexShrink: 0, gap: 5 }}>
              <MousePointerClick size={13} aria-hidden="true" />
              <span>悬停查看详情 · 点击文件夹下钻 · 点击文件预览</span>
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
          style={{
            padding: 10,
            background: 'var(--bg-subtle)',
          }}
        >
          <div
            ref={containerRef}
            style={{
              position: 'relative',
              width: '100%',
              height: 452,
              background: 'var(--bg-subtle)',
              overflow: 'hidden',
              userSelect: 'none',
              borderRadius: 10,
            }}
            onMouseMove={(e) => {
              const el = containerRef.current;
              if (!el) return;
              const bounds = el.getBoundingClientRect();
              setPointerPos({ x: e.clientX - bounds.left, y: e.clientY - bounds.top });
            }}
            onMouseLeave={() => {
              setHoveredPath(null);
              setPointerPos(null);
            }}
          >
            {rects.map((rect) => {
              const { node } = rect;
              const isHovered = hoveredPath === node.path;
              const dirTone = node.isDirectory
                ? dirColorMap.get(node.path) || STUDIO_DIRECTORY_PALETTE[0]
                : null;
              const fileColor = node.syntheticOthers
                ? '#475569'
                : STUDIO_FILE_CATEGORY_COLORS[node.category];

              // Apply subtle inner gap visually while keeping pure layout math untouched
              const inset = rect.width > 12 && rect.height > 12 ? 2 : 0.5;
              const tileW = Math.max(1, rect.width - inset * 2);
              const tileH = Math.max(1, rect.height - inset * 2);
              const showBoth = tileW >= 74 && tileH >= 44;
              const showNameOnly = !showBoth && tileW >= 46 && tileH >= 24;
              const interactive = !node.syntheticOthers;

              return (
                <div
                  key={node.path}
                  role={interactive ? 'button' : undefined}
                  tabIndex={interactive ? 0 : undefined}
                  aria-label={`${node.name}，${formatBytes(node.size)}，占 ${rect.percent.toFixed(1)}%`}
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
                    left: rect.x + inset,
                    top: rect.y + inset,
                    width: tileW,
                    height: tileH,
                    padding: tileW >= 80 ? '7px 9px' : '4px 6px',
                    boxSizing: 'border-box',
                    background: dirTone
                      ? `linear-gradient(155deg, ${dirTone.top} 0%, ${dirTone.bottom} 100%)`
                      : `linear-gradient(155deg, ${fileColor} 0%, ${fileColor}e6 100%)`,
                    border: isHovered
                      ? '2px solid rgba(255, 255, 255, 0.96)'
                      : '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: tileW > 18 && tileH > 18 ? 8 : 4,
                    color: '#ffffff',
                    cursor: interactive ? 'pointer' : 'default',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    transition: 'filter 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease',
                    filter: isHovered
                      ? 'brightness(1.12)'
                      : hoveredPath
                      ? 'brightness(0.92)'
                      : 'none',
                    zIndex: isHovered ? 4 : 1,
                    boxShadow: isHovered
                      ? '0 8px 22px rgba(7, 10, 18, 0.34)'
                      : 'inset 0 1px 0 rgba(255, 255, 255, 0.14)',
                  }}
                >
                  {(showBoth || showNameOnly) && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        minWidth: 0,
                        textShadow: '0 1px 2px rgba(7, 10, 18, 0.42)',
                      }}
                    >
                      {node.isDirectory && tileW >= 86 && (
                        <Folder
                          size={12}
                          style={{ flexShrink: 0, opacity: 0.92 }}
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className="truncate"
                        style={{
                          fontSize: tileW >= 148 && tileH >= 66 ? 13 : 11.5,
                          fontWeight: node.isDirectory ? 700 : 600,
                          lineHeight: 1.25,
                          letterSpacing: '-0.005em',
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
                        gap: 6,
                        fontSize: 11,
                        fontWeight: 550,
                        opacity: 0.94,
                        fontVariantNumeric: 'tabular-nums',
                        textShadow: '0 1px 2px rgba(7, 10, 18, 0.45)',
                      }}
                    >
                      <span className="truncate">{formatBytes(node.size)}</span>
                      {tileW >= 118 && (
                        <span
                          style={{
                            flexShrink: 0,
                            padding: '1px 5px',
                            borderRadius: 99,
                            background: 'rgba(7, 10, 18, 0.28)',
                            fontSize: 10.5,
                          }}
                        >
                          {rect.percent.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Floating Studio Tooltip Card */}
            {hoveredNode && hoveredRect && tooltipPos && (
              <div
                style={{
                  position: 'absolute',
                  left: tooltipPos.x,
                  top: tooltipPos.y,
                  width: 250,
                  pointerEvents: 'none',
                  zIndex: 20,
                  padding: '9px 11px',
                  borderRadius: 10,
                  background: 'rgba(11, 16, 28, 0.92)',
                  backdropFilter: 'blur(10px)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  boxShadow: '0 12px 28px rgba(0, 0, 0, 0.45)',
                  color: '#f8fafc',
                }}
              >
                <div className="row-between" style={{ gap: 8 }}>
                  <strong className="truncate" style={{ fontSize: 12.5 }}>
                    {hoveredNode.name}
                  </strong>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      color: '#93c5fd',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {hoveredRect.percent.toFixed(1)}%
                  </span>
                </div>
                <div
                  className="row-between"
                  style={{
                    marginTop: 4,
                    fontSize: 11.5,
                    color: '#cbd5e1',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span>{formatBytes(hoveredNode.size, 2)}</span>
                  <span>
                    {hoveredNode.syntheticOthers
                      ? `${hoveredNode.itemCount} 项汇总`
                      : hoveredNode.isDirectory
                      ? `文件夹 · ${hoveredNode.itemCount} 项`
                      : FILE_CATEGORY_LABELS[hoveredNode.category]}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle Footer Legend */}
      <div
        className="row-between"
        style={{
          padding: '10px 18px',
          borderTop: '1px solid var(--border)',
          background: 'var(--bg-card)',
          fontSize: 11.5,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div className="row-wrap" style={{ gap: 14 }}>
          <span className="row" style={{ gap: 6 }}>
            <Folder size={13} color="var(--accent)" aria-hidden="true" />
            <span className="muted">目录块按占比梯度着色，点击即可下钻</span>
          </span>
          <span className="row" style={{ gap: 6 }}>
            <FileIcon size={13} color="#db2777" aria-hidden="true" />
            <span className="muted">文件块按类型着色，点击立即预览</span>
          </span>
        </div>
        <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
          当前展示 {rects.length} 个区块
        </span>
      </div>
    </div>
  );
};
