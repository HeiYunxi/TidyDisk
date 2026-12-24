import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, LayoutDashboard, Lock, Search, Trash2 } from 'lucide-react';
import type { PetSkin, SystemSnapshot } from '../types/electron';
import { formatBytes } from '../utils/format';

type PetMood = 'calm' | 'busy' | 'alert';

function getMood(ramPct: number, cpuPct: number, diskPct: number): PetMood {
  if (ramPct >= 82 || diskPct >= 90 || cpuPct >= 85) return 'alert';
  if (ramPct >= 62 || cpuPct >= 45 || diskPct >= 75) return 'busy';
  return 'calm';
}

const MOOD_COLORS: Record<
  PetMood,
  { ring: string; bodyFrom: string; bodyTo: string; glow: string }
> = {
  calm: {
    ring: '#818cf8',
    bodyFrom: '#4f46e5',
    bodyTo: '#7c3aed',
    glow: 'rgba(79, 70, 229, 0.38)',
  },
  busy: {
    ring: '#f59e0b',
    bodyFrom: '#f59e0b',
    bodyTo: '#ea580c',
    glow: 'rgba(245, 158, 11, 0.38)',
  },
  alert: {
    ring: '#f43f5e',
    bodyFrom: '#f43f5e',
    bodyTo: '#e11d48',
    glow: 'rgba(225, 29, 72, 0.45)',
  },
};

export const PetWidget: React.FC = () => {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [hovered, setHovered] = useState(false);
  const [poked, setPoked] = useState(false);
  const [speech, setSpeech] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<'light' | 'dark' | 'system'>('light');
  const [osDark, setOsDark] = useState<boolean>(() => {
    try {
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });
  const [skin, setSkin] = useState<PetSkin>('cat');
  const [locked, setLocked] = useState(false);
  const [petOpacity, setPetOpacity] = useState(1);

  const dark = themeMode === 'system' ? osDark : themeMode === 'dark';

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const handleChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
    setOsDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const pointerDownRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startScreenX: number;
    startScreenY: number;
    winStartX: number;
    winStartY: number;
  }>({
    active: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
    winStartX: 0,
    winStartY: 0,
  });

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragRef.current;
      if (!st.active) return;
      const dx = e.screenX - st.startScreenX;
      const dy = e.screenY - st.startScreenY;
      if (!st.moved && Math.hypot(dx, dy) > 4) {
        st.moved = true;
      }
      if (st.moved) {
        void window.tidyApi.setPetPosition(st.winStartX + dx, st.winStartY + dy);
      }
    };

    const endDrag = () => {
      pointerDownRef.current = false;
      const wasMoved = dragRef.current.active && dragRef.current.moved;
      dragRef.current.active = false;
      if (wasMoved) {
        void window.tidyApi.snapPetToEdge();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  const handleDragStart = async (e: React.PointerEvent) => {
    if (e.button !== 0 || locked) return;
    if ((e.target as HTMLElement).closest('button')) return;

    pointerDownRef.current = true;
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    const pos = await window.tidyApi.getPetPosition();
    if (!pointerDownRef.current || !pos) return;
    dragRef.current = {
      active: true,
      moved: false,
      startScreenX,
      startScreenY,
      winStartX: pos.x,
      winStartY: pos.y,
    };
  };

  useEffect(() => {
    let mounted = true;

    void window.tidyApi
      .getSystemSnapshot()
      .then((snap) => {
        if (mounted) setSnapshot(snap);
      })
      .catch(() => {
        // Ignore transient errors
      });

    const unsubSnapshot = window.tidyApi.onSystemSnapshot((snap) => {
      if (mounted) setSnapshot(snap);
    });

    void window.tidyApi.getSettings().then((s) => {
      if (!mounted) return;
      setThemeMode(s.theme || 'light');
      setSkin(s.petSkin || 'cat');
      setLocked(Boolean(s.petLocked));
      setPetOpacity(typeof s.petOpacity === 'number' ? s.petOpacity : 1);
    });
    const unsub = window.tidyApi.onSettingsChanged((s) => {
      setThemeMode(s.theme || 'light');
      setSkin(s.petSkin || 'cat');
      setLocked(Boolean(s.petLocked));
      setPetOpacity(typeof s.petOpacity === 'number' ? s.petOpacity : 1);
    });

    return () => {
      mounted = false;
      unsubSnapshot();
      unsub();
    };
  }, []);

  const ramPct = snapshot?.memory.usagePercent ?? 0;
  const cpuPct = snapshot?.cpu.usagePercent ?? 0;
  const primaryDisk = snapshot?.disks[0];
  const diskPct = primaryDisk?.usagePercent ?? 0;
  const diskFreeText = primaryDisk ? formatBytes(primaryDisk.free, 0) : '--';

  const mood = getMood(ramPct, cpuPct, diskPct);
  const palette = MOOD_COLORS[mood];

  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (Math.min(100, ramPct) / 100) * circumference;

  const handlePoke = () => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    setPoked(true);
    setTimeout(() => setPoked(false), 420);

    const lines =
      mood === 'alert'
        ? ['内存有点挤，快点清理吧!', '有点烫啦，去看看缓存吧~']
        : mood === 'busy'
        ? [`CPU ${cpuPct.toFixed(0)}%，干活中!`, `主盘还剩 ${diskFreeText}`]
        : [
            `状态超棒! 盘余 ${diskFreeText}`,
            '双击打开主界面，右键换皮肤~',
            '今天也要保持磁盘整洁!',
          ];

    const next = lines[Math.floor(Math.random() * lines.length)];
    setSpeech(next);
    setTimeout(() => setSpeech(null), 2600);
  };

  const effectiveOpacity = hovered && petOpacity < 0.85 ? 0.94 : petOpacity;

  return (
    <div
      className={`pet-root skin-${skin} ${dark ? 'pet-dark' : ''}`}
      style={{ opacity: effectiveOpacity }}
      onPointerDown={(e) => void handleDragStart(e)}
      onPointerUp={() => {
        pointerDownRef.current = false;
      }}
      onPointerCancel={() => {
        pointerDownRef.current = false;
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        void window.tidyApi.showPetContextMenu();
      }}
    >
      {/* Speech Bubble */}
      <div className={`pet-bubble ${speech || mood === 'alert' ? 'visible' : ''}`}>
        {speech || (mood === 'alert' ? '内存偏高，点我清理!' : '')}
      </div>

      {/* Avatar Stage (hidden in minimal pill skin) */}
      {skin !== 'pill' && (
        <div
          className={`pet-stage ${poked ? 'pet-bounce' : ''} mood-${mood}`}
          style={{ cursor: locked ? 'default' : 'grab' }}
          onClick={handlePoke}
          onDoubleClick={() => void window.tidyApi.openMainWindow('dashboard')}
          title={
            locked
              ? '位置已锁定 · 双击打开主界面 · 右键解锁或切换皮肤'
              : '按住拖动位置 · 双击打开主界面 · 右键切换皮肤'
          }
        >
          <svg width="96" height="96" viewBox="0 0 96 96" style={{ overflow: 'visible' }}>
            <defs>
              <linearGradient id="petBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={palette.bodyFrom} />
                <stop offset="100%" stopColor={palette.bodyTo} />
              </linearGradient>
              <filter id="petGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor={palette.glow} />
              </filter>
            </defs>

            {/* Outer RAM Progress Halo */}
            <circle
              cx="48"
              cy="50"
              r={radius}
              fill="none"
              stroke={dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'}
              strokeWidth="5"
            />
            <circle
              cx="48"
              cy="50"
              r={radius}
              fill="none"
              stroke={palette.ring}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 48 50)"
              style={{ transition: 'stroke-dashoffset 0.5s ease, stroke 0.3s ease' }}
            />

            {skin === 'cat' ? (
              <>
                <path
                  d="M27 32 L23 15 L39 24 Z"
                  fill="url(#petBodyGrad)"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M69 32 L73 15 L57 24 Z"
                  fill="url(#petBodyGrad)"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path d="M27.5 28.5 L26 20 L34 25 Z" fill="#fbcfe8" opacity="0.7" />
                <path d="M68.5 28.5 L70 20 L62 25 Z" fill="#fbcfe8" opacity="0.7" />

                <circle
                  cx="48"
                  cy="50"
                  r="30"
                  fill="url(#petBodyGrad)"
                  filter="url(#petGlow)"
                  stroke="rgba(255,255,255,0.4)"
                  strokeWidth="1.8"
                />
                <ellipse cx="38" cy="34" rx="10" ry="5" fill="#ffffff" opacity="0.22" />
                <ellipse cx="31" cy="54" rx="4.5" ry="2.6" fill="#f9a8d4" opacity="0.65" />
                <ellipse cx="65" cy="54" rx="4.5" ry="2.6" fill="#f9a8d4" opacity="0.65" />

                {mood === 'calm' && (
                  <g>
                    <circle cx="37" cy="48" r="3.6" fill="#ffffff" />
                    <circle cx="59" cy="48" r="3.6" fill="#ffffff" />
                    <circle cx="38" cy="47.2" r="1.4" fill="#0f172a" />
                    <circle cx="60" cy="47.2" r="1.4" fill="#0f172a" />
                    <path
                      d="M43 56 Q48 61 53 56"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  </g>
                )}

                {mood === 'busy' && (
                  <g>
                    <path
                      d="M33 47 Q37 44 41 47"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M55 47 Q59 44 63 47"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                    />
                    <circle cx="48" cy="57" r="2.6" fill="#ffffff" />
                  </g>
                )}

                {mood === 'alert' && (
                  <g>
                    <path
                      d="M34 45 L40 50 M40 45 L34 50"
                      stroke="#ffffff"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M56 45 L62 50 M62 45 L56 50"
                      stroke="#ffffff"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <ellipse cx="48" cy="58" rx="4.5" ry="3" fill="#ffffff" />
                    <path
                      className="pet-sweat"
                      d="M68 35 C68 35 72 40 72 42.5 A4 4 0 0 1 64 42.5 C64 40 68 35 68 35 Z"
                      fill="#bae6fd"
                    />
                  </g>
                )}
              </>
            ) : (
              /* Orb Skin: sleek futuristic core gauge */
              <>
                <circle
                  cx="48"
                  cy="50"
                  r="30"
                  fill="url(#petBodyGrad)"
                  filter="url(#petGlow)"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="2"
                />
                <circle
                  cx="48"
                  cy="50"
                  r="23"
                  fill="rgba(15,23,42,0.22)"
                  stroke="rgba(255,255,255,0.2)"
                  strokeWidth="1"
                />
                <text
                  x="48"
                  y="52"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="17"
                  fontWeight="800"
                >
                  {Math.round(ramPct)}%
                </text>
                <text
                  x="48"
                  y="64"
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.85)"
                  fontSize="9"
                  fontWeight="600"
                >
                  RAM
                </text>
              </>
            )}
          </svg>
        </div>
      )}

      {/* Live Telemetry Capsule / Hover Action Bar */}
      <div
        className="pet-pill"
        style={{ cursor: locked ? 'default' : 'grab' }}
        onDoubleClick={() => void window.tidyApi.openMainWindow('dashboard')}
      >
        {!hovered ? (
          <div className="pet-stats">
            <div className="pet-stat-row">
              <span className="pet-dot" style={{ background: palette.ring }} />
              <span>RAM</span>
              <strong>{Math.round(ramPct)}%</strong>
              <span className="pet-sep">·</span>
              <span>CPU</span>
              <strong>{Math.round(cpuPct)}%</strong>
              {locked && <Lock size={10} style={{ opacity: 0.6, marginLeft: 2 }} />}
            </div>
            <div className="pet-disk-sub">主盘可用 {diskFreeText}</div>
          </div>
        ) : (
          <div className="pet-actions">
            <button
              className="pet-btn"
              title="打开主界面"
              onClick={() => void window.tidyApi.openMainWindow('dashboard')}
            >
              <LayoutDashboard size={13} />
              <span>面板</span>
            </button>
            <button
              className="pet-btn"
              title="快速查找文件"
              onClick={() => void window.tidyApi.openMainWindow('search')}
            >
              <Search size={13} />
            </button>
            <button
              className="pet-btn"
              title="扫描清理"
              onClick={() => void window.tidyApi.openMainWindow('cleaner')}
            >
              <Trash2 size={13} />
              <span>清理</span>
            </button>
            <button
              className="pet-btn pet-btn-muted"
              title="暂时隐藏桌宠"
              onClick={() => void window.tidyApi.toggleDesktopPet(false)}
            >
              <EyeOff size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
